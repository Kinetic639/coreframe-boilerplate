/**
 * Organization Management Service
 *
 * Covers all org-management domains: profile, members, invitations,
 * roles, billing, positions, and branches.
 *
 * Constraints:
 * - Server-only (never import from client components)
 * - Uses authenticated Supabase client only (no service role)
 * - Never bypasses RLS
 * - Fail-closed: returns structured errors, never throws to callers
 */

import "server-only";

import { roleErrorKey } from "@/lib/permissions/role-errors";
import type { AccessMap } from "@repo/contracts/access-levels";

import { SupabaseClient } from "@supabase/supabase-js";
import { groupMembersByBranch } from "@repo/domain/organization";
import { getSignedAvatarUrl, getSignedAvatarUrls } from "@/server/storage/avatar-signed-url";
import {
  isAssignablePermission,
  type CatalogPermission,
} from "@/lib/permissions/permission-catalog";

// ─── Shared Types ────────────────────────────────────────────────────────────

export type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

/**
 * Normalize a Supabase/Postgres error to a user-friendly message.
 * RLS denials (code 42501 or "row-level security" in message) are converted
 * to a human-readable string so raw Postgres text never reaches client toasts.
 */
function normalizeDbError(error: { code?: string; message: string }): string {
  // Role guards in the database: keep their stable prefix so the action layer
  // can show a translated message.
  if (roleErrorKey(error.message)) {
    return error.message;
  }
  if (
    error.code === "42501" ||
    error.message?.includes("row-level security") ||
    error.message?.includes("violates row-level security policy")
  ) {
    return "You don't have permission to manage roles for this branch.";
  }
  return error.message;
}

// ─── Profile ─────────────────────────────────────────────────────────────────

export interface OrgProfileData {
  organization_id: string;
  name: string | null;
  name_2: string | null;
  slug: string | null;
  bio: string | null;
  website: string | null;
  logo_url: string | null;
  theme_color: string | null;
  font_color: string | null;
  /** IANA zone for the whole organization (default Europe/Warsaw). */
  timezone: string | null;
  created_at: string | null;
}

export interface UpdateOrgProfileInput {
  name?: string | null;
  name_2?: string | null;
  slug?: string | null;
  bio?: string | null;
  website?: string | null;
  logo_url?: string | null;
  theme_color?: string | null;
  font_color?: string | null;
  timezone?: string;
}

export class OrgProfileService {
  static async getProfile(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<OrgProfileData>> {
    const { data, error } = await supabase
      .from("organization_profiles")
      .select(
        "organization_id, name, name_2, slug, bio, website, logo_url, theme_color, font_color, timezone, created_at"
      )
      .eq("organization_id", orgId)
      .maybeSingle();

    if (error) return { success: false, error: error.message };
    if (!data) return { success: false, error: "Organization profile not found" };
    return { success: true, data };
  }

  static async updateProfile(
    supabase: SupabaseClient,
    orgId: string,
    input: UpdateOrgProfileInput
  ): Promise<ServiceResult<OrgProfileData>> {
    // If slug is being updated, sync it to organizations.slug (canonical + unique constraint).
    // The trigger trg_sync_org_slug_to_profile will propagate it back to organization_profiles.
    if (input.slug !== undefined) {
      const { error: orgSlugError } = await supabase
        .from("organizations")
        .update({ slug: input.slug })
        .eq("id", orgId);
      if (orgSlugError) return { success: false, error: orgSlugError.message };
    }

    const { data, error } = await supabase
      .from("organization_profiles")
      .update(input)
      .eq("organization_id", orgId)
      .select(
        "organization_id, name, name_2, slug, bio, website, logo_url, theme_color, font_color, timezone, created_at"
      )
      .maybeSingle();

    if (error) return { success: false, error: error.message };
    if (!data) return { success: false, error: "Update failed or unauthorized" };
    return { success: true, data };
  }

  static async uploadLogo(
    supabase: SupabaseClient,
    orgId: string,
    file: File
  ): Promise<ServiceResult<string>> {
    // Delete any existing logo files for this org to avoid storage UPDATE path
    const { data: existingFiles } = await supabase.storage
      .from("org-logos")
      .list(orgId, { limit: 10 });
    if (existingFiles && existingFiles.length > 0) {
      const paths = existingFiles.map((f) => `${orgId}/${f.name}`);
      await supabase.storage.from("org-logos").remove(paths);
    }

    const ext = file.name.split(".").pop() ?? "jpg";
    const path = `${orgId}/logo_${Date.now()}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from("org-logos")
      .upload(path, file, { upsert: false, contentType: file.type });

    if (uploadError) return { success: false, error: uploadError.message };

    const { data: urlData } = supabase.storage.from("org-logos").getPublicUrl(path);
    const publicUrl = urlData?.publicUrl;
    if (!publicUrl) return { success: false, error: "Failed to get public URL for logo" };

    // Save public URL to profile
    const updateResult = await OrgProfileService.updateProfile(supabase, orgId, {
      logo_url: publicUrl,
    });
    if (!updateResult.success) return updateResult as { success: false; error: string };

    return { success: true, data: publicUrl };
  }
}

// ─── Members ─────────────────────────────────────────────────────────────────

export interface OrgMember {
  id: string;
  organization_id: string;
  user_id: string;
  status: string;
  joined_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  // Joined user info
  user_email: string | null;
  user_first_name: string | null;
  user_last_name: string | null;
  user_avatar_url: string | null;
  // Joined role info (includes org-scoped and branch-scoped assignments)
  roles: Array<{ id: string; name: string; scope: "org" | "branch"; scope_id: string }>;
}

/** One group in the getMembersGroupedByBranch result. */
export interface BranchMemberGroup {
  /** Branch UUID, or null for the "org-only / unassigned" group. */
  branchId: string | null;
  /** Branch display name, or null for the unassigned group. */
  branchName: string | null;
  /** Members who have at least one branch-scoped role in this branch. */
  members: OrgMember[];
}

export class OrgMembersService {
  static async listMembers(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<OrgMember[]>> {
    // Fetch members, then join user info in a second query to avoid RLS join issues
    const { data: members, error } = await supabase
      .from("organization_members")
      .select("id, organization_id, user_id, status, joined_at, created_at, updated_at")
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true });

    if (error) return { success: false, error: error.message };

    const userIds = (members ?? []).map((m) => m.user_id);
    if (userIds.length === 0) return { success: true, data: [] };

    const { data: users, error: usersError } = await supabase
      .from("users")
      .select("id, email, first_name, last_name, avatar_url, avatar_path")
      .in("id", userIds);

    if (usersError) return { success: false, error: usersError.message };

    const userMap = new Map((users ?? []).map((u) => [u.id, u]));
    // Uploaded avatars are private storage objects: sign them (one call for the list)
    const signedAvatars = await getSignedAvatarUrls(
      (users ?? [])
        .filter((u) => u.avatar_path)
        .map((u) => ({ userId: u.id, avatarPath: u.avatar_path as string }))
    );

    // Fetch org-scoped role assignments
    const { data: orgAssignments } = await supabase
      .from("user_role_assignments")
      .select("user_id, role_id, scope, scope_id, roles!inner(id, name)")
      .eq("scope", "org")
      .eq("scope_id", orgId)
      .in("user_id", userIds)
      .is("deleted_at", null);

    // Fetch branch-scoped role assignments (for branches belonging to this org)
    const { data: orgBranchList } = await supabase
      .from("branches")
      .select("id")
      .eq("organization_id", orgId)
      .is("deleted_at", null);
    const memberBranchIds = (orgBranchList ?? []).map((b) => b.id);

    let branchRoleAssignments: NonNullable<typeof orgAssignments> = [];
    if (memberBranchIds.length > 0) {
      const { data: ba } = await supabase
        .from("user_role_assignments")
        .select("user_id, role_id, scope, scope_id, roles!inner(id, name)")
        .eq("scope", "branch")
        .in("scope_id", memberBranchIds)
        .in("user_id", userIds)
        .is("deleted_at", null);
      branchRoleAssignments = ba ?? [];
    }

    const rolesByUser = new Map<
      string,
      Array<{ id: string; name: string; scope: "org" | "branch"; scope_id: string }>
    >();
    for (const a of [...(orgAssignments ?? []), ...branchRoleAssignments]) {
      const rawAssignment = a as unknown as {
        user_id: string;
        role_id: string;
        scope: string;
        scope_id: string;
        roles: { id: string; name: string } | { id: string; name: string }[];
      };
      const rawRole = rawAssignment.roles;
      const role = Array.isArray(rawRole) ? rawRole[0] : rawRole;
      if (!role) continue;
      const existing = rolesByUser.get(rawAssignment.user_id) ?? [];
      rolesByUser.set(rawAssignment.user_id, [
        ...existing,
        {
          id: role.id,
          name: role.name,
          scope: rawAssignment.scope as "org" | "branch",
          scope_id: rawAssignment.scope_id,
        },
      ]);
    }

    const result: OrgMember[] = (members ?? []).map((m) => {
      const u = userMap.get(m.user_id);
      return {
        ...m,
        user_email: u?.email ?? null,
        user_first_name: u?.first_name ?? null,
        user_last_name: u?.last_name ?? null,
        user_avatar_url: signedAvatars.get(m.user_id) ?? u?.avatar_url ?? null,
        roles: rolesByUser.get(m.user_id) ?? [],
      };
    });

    return { success: true, data: result };
  }

  static async updateMemberStatus(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    status: "active" | "inactive"
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase
      .from("organization_members")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("organization_id", orgId)
      .eq("user_id", userId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return { success: true, data: undefined };
  }

  static async removeMember(
    supabase: SupabaseClient,
    orgId: string,
    userId: string
  ): Promise<ServiceResult<void>> {
    const now = new Date().toISOString();

    // Step 1: Soft-delete the membership
    const { error } = await supabase
      .from("organization_members")
      .update({ deleted_at: now })
      .eq("organization_id", orgId)
      .eq("user_id", userId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };

    // Step 2: Revoke org-scoped role assignments (prevents stale-role SELECT access)
    await supabase
      .from("user_role_assignments")
      .update({ deleted_at: now })
      .eq("user_id", userId)
      .eq("scope", "org")
      .eq("scope_id", orgId)
      .is("deleted_at", null);

    // Step 3: Revoke branch-scoped role assignments for branches in this org
    const { data: branches } = await supabase
      .from("branches")
      .select("id")
      .eq("organization_id", orgId)
      .is("deleted_at", null);

    if (branches && branches.length > 0) {
      const branchIds = branches.map((b) => b.id);
      await supabase
        .from("user_role_assignments")
        .update({ deleted_at: now })
        .eq("user_id", userId)
        .eq("scope", "branch")
        .in("scope_id", branchIds)
        .is("deleted_at", null);
    }

    return { success: true, data: undefined };
  }

  static async getMember(
    supabase: SupabaseClient,
    orgId: string,
    userId: string
  ): Promise<ServiceResult<OrgMember>> {
    const { data: member, error } = await supabase
      .from("organization_members")
      .select("id, organization_id, user_id, status, joined_at, created_at, updated_at")
      .eq("organization_id", orgId)
      .eq("user_id", userId)
      .is("deleted_at", null)
      .maybeSingle();

    if (error) return { success: false, error: error.message };
    if (!member) return { success: false, error: "Member not found" };

    const { data: user } = await supabase
      .from("users")
      .select("id, email, first_name, last_name, avatar_url, avatar_path")
      .eq("id", userId)
      .maybeSingle();

    const signedAvatar = user ? await getSignedAvatarUrl(user.id, user.avatar_path) : null;

    return {
      success: true,
      data: {
        ...member,
        user_email: user?.email ?? null,
        user_first_name: user?.first_name ?? null,
        user_last_name: user?.last_name ?? null,
        user_avatar_url: signedAvatar ?? user?.avatar_url ?? null,
        roles: [],
      },
    };
  }

  /**
   * Returns org members grouped by the branch(es) where they hold at least one
   * branch-scoped role assignment.
   *
   * Derived grouping only — no separate branch_members table.
   * - Members with zero branch assignments go in the "org-only / unassigned" group
   *   (branchId: null, branchName: null).
   * - A member with assignments in multiple branches appears in each relevant group.
   * - Groups are ordered by branch name; the unassigned group is always last.
   */
  static async getMembersGroupedByBranch(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<BranchMemberGroup[]>> {
    const membersResult = await OrgMembersService.listMembers(supabase, orgId);
    if (!membersResult.success) return membersResult as { success: false; error: string };
    const members = membersResult.data;

    const { data: branches, error: branchError } = await supabase
      .from("branches")
      .select("id, name")
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("name");

    if (branchError) return { success: false, error: branchError.message };

    const branchNameMap = new Map(
      (branches ?? []).map((b) => [b.id, (b.name as string | null) ?? null])
    );

    return { success: true, data: groupMembersByBranch(members, branchNameMap) };
  }
}

// ─── Invitations ─────────────────────────────────────────────────────────────

export interface OrgInvitation {
  id: string;
  email: string;
  invited_by: string;
  organization_id: string | null;
  token: string;
  status: string;
  expires_at: string | null;
  accepted_at: string | null;
  declined_at: string | null;
  created_at: string | null;
  deleted_at: string | null;
  invited_first_name: string | null;
  invited_last_name: string | null;
  role_summary: string | null; // computed from IRA rows (comma-separated role names)
  /** Role names on the invitation, as stored (system roles still need a display name). */
  role_names?: string[];
}

export interface InvitationRoleAssignment {
  role_id: string;
  scope: "org" | "branch";
  scope_id?: string | null; // null for org-scope
}

export interface CreateInvitationInput {
  email: string;
  invited_first_name?: string | null;
  invited_last_name?: string | null;
  role_assignments?: InvitationRoleAssignment[];
  expires_at?: string | null;
}

export class OrgInvitationsService {
  static async listInvitations(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<OrgInvitation[]>> {
    const { data, error } = await supabase
      .from("invitations")
      .select(
        "id, email, invited_by, organization_id, token, status, expires_at, accepted_at, declined_at, created_at, deleted_at, invited_first_name, invited_last_name, invitation_role_assignments(role_id, roles(name))"
      )
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false });

    if (error) return { success: false, error: error.message };

    const rows = (data ?? []).map((row) => {
      const ira = row.invitation_role_assignments as unknown as
        | { role_id: string; roles: { name: string } | null }[]
        | null;
      const names = (ira ?? [])
        .map((r) => r.roles?.name)
        .filter((n): n is string => Boolean(n))
        .sort();
      const roleNames = names.join(", ");
      return {
        ...row,
        invitation_role_assignments: undefined,
        role_summary: roleNames || null,
        role_names: names,
      } as OrgInvitation;
    });

    return { success: true, data: rows };
  }

  static async createInvitation(
    supabase: SupabaseClient,
    orgId: string,
    invitedBy: string,
    input: CreateInvitationInput
  ): Promise<ServiceResult<OrgInvitation>> {
    // Eligibility check via RPC (self-invite, already member, duplicate pending)
    const { data: eligData, error: eligErr } = await supabase.rpc("check_invitation_eligibility", {
      p_org_id: orgId,
      p_email: input.email,
      p_inviter_id: invitedBy,
    });
    if (eligErr) return { success: false, error: eligErr.message };
    const eligResult = eligData as { eligible: boolean; reason?: string };
    if (!eligResult.eligible) {
      const reason = eligResult.reason ?? "INVITE_INELIGIBLE";
      return { success: false, error: reason };
    }

    // The plan's user limit: people with the ERP app take a seat, requesters do not.
    const seat = await OrgRolesService.checkInvitationSeat(supabase, orgId, [
      ...new Set((input.role_assignments ?? []).map((ra) => ra.role_id)),
    ]);
    if (seat.success && seat.data?.allowed === false) {
      return { success: false, error: "SEAT_LIMIT" };
    }

    const token = crypto.randomUUID();
    const expiresAt =
      input.expires_at ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(); // 7 days

    const { data, error } = await supabase
      .from("invitations")
      .insert({
        email: input.email.toLowerCase().trim(),
        invited_by: invitedBy,
        organization_id: orgId,
        token,
        status: "pending",
        expires_at: expiresAt,
        invited_first_name: input.invited_first_name ?? null,
        invited_last_name: input.invited_last_name ?? null,
      })
      .select(
        "id, email, invited_by, organization_id, token, status, expires_at, accepted_at, declined_at, created_at, deleted_at, invited_first_name, invited_last_name"
      )
      .maybeSingle();

    if (error) return { success: false, error: error.message };
    if (!data) return { success: false, error: "Failed to create invitation" };

    // Insert role assignments if provided
    if (input.role_assignments && input.role_assignments.length > 0) {
      const iraRows = input.role_assignments.map((ra) => ({
        invitation_id: data.id,
        role_id: ra.role_id,
        scope: ra.scope,
        scope_id: ra.scope === "branch" ? (ra.scope_id ?? null) : null,
      }));
      const { error: iraErr } = await supabase.from("invitation_role_assignments").insert(iraRows);
      if (iraErr) {
        // Rollback the invitation (best effort)
        await supabase.from("invitations").delete().eq("id", data.id);
        return { success: false, error: iraErr.message };
      }
    }

    return { success: true, data: { ...data, role_summary: null } };
  }

  static async cancelInvitation(
    supabase: SupabaseClient,
    invitationId: string
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase
      .from("invitations")
      .update({ status: "cancelled" })
      .eq("id", invitationId)
      .eq("status", "pending")
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return { success: true, data: undefined };
  }

  static async resendInvitation(
    supabase: SupabaseClient,
    invitationId: string
  ): Promise<ServiceResult<{ token: string; email: string; organization_id: string }>> {
    // Generate a new token and extend expiry
    const newToken = crypto.randomUUID();
    const newExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const { data, error } = await supabase
      .from("invitations")
      .update({ token: newToken, expires_at: newExpiry, status: "pending" })
      .eq("id", invitationId)
      .is("deleted_at", null)
      .select("token, email, organization_id")
      .maybeSingle();

    if (error) return { success: false, error: error.message };
    if (!data) return { success: false, error: "Invitation not found or unauthorized" };
    if (!data.organization_id) return { success: false, error: "Invitation has no organization" };
    return {
      success: true,
      data: { token: data.token, email: data.email, organization_id: data.organization_id },
    };
  }

  static async acceptInvitation(
    supabase: SupabaseClient,
    token: string
  ): Promise<ServiceResult<{ organization_id: string }>> {
    const { data, error } = await supabase.rpc("accept_invitation_and_join_org", {
      p_token: token,
    });

    if (error) return { success: false, error: error.message };

    const result = data as { success: boolean; error_code?: string; organization_id?: string };
    if (!result.success) return { success: false, error: result.error_code ?? "Acceptance failed" };
    if (!result.organization_id) return { success: false, error: "No organization returned" };

    return { success: true, data: { organization_id: result.organization_id } };
  }

  static async cleanupExpiredInvitations(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<number>> {
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from("invitations")
      .update({ status: "expired" })
      .eq("organization_id", orgId)
      .eq("status", "pending")
      .lt("expires_at", now)
      .is("deleted_at", null)
      .select("id");

    if (error) return { success: false, error: error.message };
    return { success: true, data: (data ?? []).length };
  }
}

// ─── Roles ────────────────────────────────────────────────────────────────────

export interface OrgRole {
  id: string;
  organization_id: string | null;
  name: string;
  description: string | null;
  is_basic: boolean;
  scope_type: string;
  deleted_at: string | null;
  permission_slugs: string[];
  /** Level per module; null = a hand-picked permission list. */
  access?: AccessMap | null;
  /** Single permissions switched on above the levels. */
  extra_permissions?: string[];
  /** The starter role this role was made from. */
  template_key?: string | null;
  /** How many people hold the role (organization and branches). */
  holder_count?: number;
}

export interface CreateRoleInput {
  name: string;
  description?: string | null;
  permission_slugs?: string[];
  scope_type?: "org" | "branch";
  /** Levels instead of a permission list. */
  access?: AccessMap;
  extra_permissions?: string[];
}

export interface SeatStatus {
  /** organization.max_users from the plan; -1 = no limit. */
  limit: number;
  members: number;
  pending: number;
  used: number;
}

export interface OrgRoleAssignment {
  id: string;
  role_id: string;
  role_name: string;
  role_is_basic: boolean;
  role_scope_type: string;
  scope: string;
  scope_id: string;
  branch_name: string | null;
}

export interface OrgMemberAccess {
  user_id: string;
  assignments: OrgRoleAssignment[];
}

export class OrgRolesService {
  /** Every permission an organization may put in a role (platform-only ones left out). */
  static async listPermissionCatalog(
    supabase: SupabaseClient
  ): Promise<ServiceResult<CatalogPermission[]>> {
    const { data, error } = await supabase
      .from("permissions")
      .select("slug, category, name")
      .is("deleted_at", null)
      .order("slug");
    if (error) return { success: false, error: error.message };
    return {
      success: true,
      data: ((data ?? []) as CatalogPermission[]).filter(isAssignablePermission),
    };
  }

  /**
   * The slugs a role may not be given: unknown ones and platform-only ones.
   * Checked before a role is saved, so a crafted request cannot hand out
   * superadmin permissions.
   */
  static async unassignableSlugs(
    supabase: SupabaseClient,
    slugs: string[]
  ): Promise<ServiceResult<string[]>> {
    const unique = [...new Set(slugs)];
    if (unique.length === 0) return { success: true, data: [] };
    const { data, error } = await supabase
      .from("permissions")
      .select("slug, category")
      .in("slug", unique)
      .is("deleted_at", null);
    if (error) return { success: false, error: error.message };
    const ok = new Set(
      ((data ?? []) as { slug: string; category: string | null }[])
        .filter(isAssignablePermission)
        .map((p) => p.slug)
    );
    return { success: true, data: unique.filter((s) => !ok.has(s)) };
  }

  static async listRoles(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<OrgRole[]>> {
    const { data: roles, error } = await supabase
      .from("roles")
      .select(
        "id, organization_id, name, description, is_basic, scope_type, deleted_at, access, extra_permissions, template_key"
      )
      .or(`organization_id.eq.${orgId},organization_id.is.null`)
      .is("deleted_at", null)
      .order("is_basic", { ascending: false });

    if (error) return { success: false, error: error.message };

    // Load permissions for each role
    const roleIds = (roles ?? []).map((r) => r.id);
    if (roleIds.length === 0) return { success: true, data: [] };

    const { data: rolePerm, error: rpErr } = await supabase
      .from("role_permissions")
      .select("role_id, permissions!inner(slug)")
      .in("role_id", roleIds);

    if (rpErr) return { success: false, error: rpErr.message };

    const permMap = new Map<string, string[]>();
    for (const rp of rolePerm ?? []) {
      const slug = (rp.permissions as any)?.slug as string;
      if (!slug) continue;
      const existing = permMap.get(rp.role_id) ?? [];
      permMap.set(rp.role_id, [...existing, slug]);
    }

    // Holders: one row per person and place; counted per person.
    const { data: holders } = await supabase
      .from("user_role_assignments")
      .select("role_id, user_id")
      .in("role_id", roleIds)
      .is("deleted_at", null);
    const holderMap = new Map<string, Set<string>>();
    for (const h of (holders ?? []) as { role_id: string; user_id: string }[]) {
      const set = holderMap.get(h.role_id) ?? new Set<string>();
      set.add(h.user_id);
      holderMap.set(h.role_id, set);
    }

    const result: OrgRole[] = (roles ?? []).map((r) => ({
      ...r,
      organization_id: r.organization_id ?? null,
      access: (r.access as AccessMap | null) ?? null,
      extra_permissions: (r.extra_permissions as string[] | null) ?? [],
      template_key: (r.template_key as string | null) ?? null,
      permission_slugs: permMap.get(r.id) ?? [],
      holder_count: holderMap.get(r.id)?.size ?? 0,
    }));

    return { success: true, data: result };
  }

  static async createRole(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateRoleInput
  ): Promise<ServiceResult<OrgRole>> {
    const { data: role, error } = await supabase
      .from("roles")
      .insert({
        organization_id: orgId,
        name: input.name,
        description: input.description ?? null,
        is_basic: false,
        scope_type: input.scope_type ?? "org",
      })
      .select("id, organization_id, name, description, is_basic, scope_type, deleted_at")
      .maybeSingle();

    if (error) return { success: false, error: error.message };
    if (!role) return { success: false, error: "Role creation failed" };

    // Levels: the database works out the permissions.
    if (input.access) {
      const setResult = await OrgRolesService.setRoleAccess(
        supabase,
        role.id,
        input.access,
        input.extra_permissions ?? []
      );
      if (!setResult.success) {
        await supabase.rpc("delete_org_role", { p_role_id: role.id });
        return setResult as { success: false; error: string };
      }
      return {
        success: true,
        data: {
          ...role,
          organization_id: role.organization_id ?? null,
          access: input.access,
          extra_permissions: input.extra_permissions ?? [],
          template_key: null,
          permission_slugs: [],
          holder_count: 0,
        },
      };
    }

    // Assign permissions if provided
    if (input.permission_slugs && input.permission_slugs.length > 0) {
      const setResult = await OrgRolesService.setRolePermissions(
        supabase,
        role.id,
        input.permission_slugs
      );
      if (!setResult.success) {
        // Do not leave an empty role behind when its permissions were refused.
        await supabase.rpc("delete_org_role", { p_role_id: role.id });
        return setResult as { success: false; error: string };
      }
    }

    return {
      success: true,
      data: {
        ...role,
        organization_id: role.organization_id ?? null,
        permission_slugs: input.permission_slugs ?? [],
      },
    };
  }

  static async updateRole(
    supabase: SupabaseClient,
    roleId: string,
    input: Partial<CreateRoleInput>
  ): Promise<ServiceResult<void>> {
    if (input.name !== undefined || input.description !== undefined) {
      const { error } = await supabase
        .from("roles")
        .update({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
        })
        .eq("id", roleId)
        .eq("is_basic", false); // Cannot edit system roles

      if (error) return { success: false, error: error.message };
    }

    if (input.access !== undefined) {
      const setResult = await OrgRolesService.setRoleAccess(
        supabase,
        roleId,
        input.access,
        input.extra_permissions ?? []
      );
      if (!setResult.success) return setResult;
    } else if (input.permission_slugs !== undefined) {
      const setResult = await OrgRolesService.setRolePermissions(
        supabase,
        roleId,
        input.permission_slugs
      );
      if (!setResult.success) return setResult;
    }

    return { success: true, data: undefined };
  }

  static async deleteRole(supabase: SupabaseClient, roleId: string): Promise<ServiceResult<void>> {
    // Uses a SECURITY DEFINER RPC to atomically:
    // 1. Soft-delete all user_role_assignments for this role (unassign members)
    // 2. Soft-delete all role_permissions
    // 3. Soft-delete the role itself
    // This avoids the RLS WITH CHECK issue on direct UPDATE via PostgREST.
    const { error } = await supabase.rpc("delete_org_role", { p_role_id: roleId });

    if (error) return { success: false, error: error.message };
    return { success: true, data: undefined };
  }

  /**
   * Replace a role's permissions. The database function saves only the
   * difference, refuses permissions the caller does not hold, and recompiles
   * every holder of the role once.
   */
  static async setRolePermissions(
    supabase: SupabaseClient,
    roleId: string,
    slugs: string[]
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase.rpc("set_role_permissions", {
      p_role_id: roleId,
      p_slugs: Array.from(new Set(slugs)),
    });

    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: undefined };
  }

  /** Give a role levels and switches; the database writes the permissions. */
  static async setRoleAccess(
    supabase: SupabaseClient,
    roleId: string,
    access: AccessMap,
    extra: string[]
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase.rpc("set_role_access", {
      p_role_id: roleId,
      p_access: access,
      p_extra: Array.from(new Set(extra)),
    });
    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: undefined };
  }

  /** The roles the caller may give (in the organization, or in one branch). */
  static async grantableRoleIds(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string | null = null
  ): Promise<ServiceResult<string[]>> {
    const { data, error } = await supabase.rpc("grantable_roles", {
      p_org_id: orgId,
      p_branch_id: branchId,
    });
    if (error) return { success: false, error: error.message };
    const rows = (data ?? []) as unknown[];
    return {
      success: true,
      data: rows.map((r) =>
        typeof r === "string" ? r : (Object.values(r as Record<string, string>)[0] ?? "")
      ),
    };
  }

  /** Seats taken against the plan's user limit. */
  static async seatStatus(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<SeatStatus>> {
    const { data, error } = await supabase.rpc("organization_seat_status", { p_org_id: orgId });
    if (error) return { success: false, error: error.message };
    return { success: true, data: data as SeatStatus };
  }

  /** Whether one more person with these roles fits in the plan's user limit. */
  static async checkInvitationSeat(
    supabase: SupabaseClient,
    orgId: string,
    roleIds: string[]
  ): Promise<ServiceResult<SeatStatus & { allowed: boolean; erp: boolean }>> {
    const { data, error } = await supabase.rpc("check_invitation_seat", {
      p_org_id: orgId,
      p_role_ids: roleIds,
    });
    if (error) return { success: false, error: error.message };
    return { success: true, data: data as SeatStatus & { allowed: boolean; erp: boolean } };
  }

  /** The owner hands the organization over; they stay as Administrator. */
  static async transferOwnership(
    supabase: SupabaseClient,
    orgId: string,
    newOwnerId: string,
    confirmName: string
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase.rpc("transfer_org_ownership", {
      p_org_id: orgId,
      p_new_owner_id: newOwnerId,
      p_confirm_name: confirmName,
    });
    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: undefined };
  }

  /**
   * What a person may do: their compiled permissions in the organization
   * (branch null) and per branch.
   */
  static async getEffectivePermissions(
    supabase: SupabaseClient,
    orgId: string,
    userId: string
  ): Promise<ServiceResult<{ org: string[]; branches: Record<string, string[]> }>> {
    const { data, error } = await supabase
      .from("user_effective_permissions")
      .select("permission_slug_exact, branch_id")
      .eq("organization_id", orgId)
      .eq("user_id", userId);
    if (error) return { success: false, error: error.message };
    const org: string[] = [];
    const branches: Record<string, string[]> = {};
    for (const row of (data ?? []) as {
      permission_slug_exact: string;
      branch_id: string | null;
    }[]) {
      if (row.branch_id) (branches[row.branch_id] ??= []).push(row.permission_slug_exact);
      else org.push(row.permission_slug_exact);
    }
    return { success: true, data: { org, branches } };
  }

  static async assignRoleToUser(
    supabase: SupabaseClient,
    userId: string,
    roleId: string,
    orgId: string,
    scope: "org" | "branch" = "org",
    scopeId?: string
  ): Promise<ServiceResult<void>> {
    const effectiveScopeId = scopeId ?? orgId;
    const { error } = await supabase.from("user_role_assignments").upsert(
      {
        user_id: userId,
        role_id: roleId,
        scope,
        scope_id: effectiveScopeId,
        deleted_at: null,
      },
      { onConflict: "user_id,role_id,scope,scope_id" }
    );

    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: undefined };
  }

  static async removeRoleFromUser(
    supabase: SupabaseClient,
    userId: string,
    roleId: string,
    orgId: string,
    scope: "org" | "branch" = "org",
    scopeId?: string
  ): Promise<ServiceResult<void>> {
    const effectiveScopeId = scopeId ?? orgId;
    const { error } = await supabase
      .from("user_role_assignments")
      .update({ deleted_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("role_id", roleId)
      .eq("scope", scope)
      .eq("scope_id", effectiveScopeId)
      .is("deleted_at", null);

    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: undefined };
  }

  static async getUserRoleAssignments(
    supabase: SupabaseClient,
    orgId: string,
    userId: string
  ): Promise<ServiceResult<string[]>> {
    // Org-scoped assignments
    const { data: orgData, error: orgErr } = await supabase
      .from("user_role_assignments")
      .select("role_id")
      .eq("scope", "org")
      .eq("scope_id", orgId)
      .eq("user_id", userId)
      .is("deleted_at", null);

    if (orgErr) return { success: false, error: orgErr.message };

    // Branch-scoped assignments (branches belonging to this org)
    const { data: branches } = await supabase
      .from("branches")
      .select("id")
      .eq("organization_id", orgId)
      .is("deleted_at", null);

    const branchIds = (branches ?? []).map((b) => b.id);
    let branchRoleIds: string[] = [];

    if (branchIds.length > 0) {
      const { data: branchData } = await supabase
        .from("user_role_assignments")
        .select("role_id")
        .eq("scope", "branch")
        .in("scope_id", branchIds)
        .eq("user_id", userId)
        .is("deleted_at", null);

      branchRoleIds = (branchData ?? []).map((r) => r.role_id);
    }

    const allRoleIds = [...new Set([...(orgData ?? []).map((r) => r.role_id), ...branchRoleIds])];
    return { success: true, data: allRoleIds };
  }

  static async getMemberAccess(
    supabase: SupabaseClient,
    orgId: string,
    userId: string
  ): Promise<ServiceResult<OrgMemberAccess>> {
    // Get branches for this org (for name lookup and branch-scope filtering)
    const { data: branches, error: brErr } = await supabase
      .from("branches")
      .select("id, name")
      .eq("organization_id", orgId)
      .is("deleted_at", null);

    if (brErr) return { success: false, error: brErr.message };

    const branchMap = new Map((branches ?? []).map((b) => [b.id, b.name as string]));
    const branchIds = Array.from(branchMap.keys());

    // Org-scoped assignments
    const { data: orgAssign, error: orgErr } = await supabase
      .from("user_role_assignments")
      .select("id, role_id, scope, scope_id, roles!inner(id, name, is_basic, scope_type)")
      .eq("user_id", userId)
      .eq("scope", "org")
      .eq("scope_id", orgId)
      .is("deleted_at", null);

    if (orgErr) return { success: false, error: orgErr.message };

    // Branch-scoped assignments
    let branchAssign: typeof orgAssign = [];
    if (branchIds.length > 0) {
      const { data: ba, error: baErr } = await supabase
        .from("user_role_assignments")
        .select("id, role_id, scope, scope_id, roles!inner(id, name, is_basic, scope_type)")
        .eq("user_id", userId)
        .eq("scope", "branch")
        .in("scope_id", branchIds)
        .is("deleted_at", null);

      if (baErr) return { success: false, error: baErr.message };
      branchAssign = ba ?? [];
    }

    const allAssignments = [...(orgAssign ?? []), ...branchAssign];
    const result: OrgRoleAssignment[] = allAssignments.map((a) => {
      const roleData = (
        a as unknown as {
          roles: { id: string; name: string; is_basic: boolean; scope_type: string };
        }
      ).roles;
      return {
        id: a.id,
        role_id: a.role_id,
        role_name: roleData?.name ?? "Unknown",
        role_is_basic: roleData?.is_basic ?? false,
        role_scope_type: roleData?.scope_type ?? "org",
        scope: a.scope,
        scope_id: a.scope_id,
        branch_name: a.scope === "branch" ? (branchMap.get(a.scope_id) ?? null) : null,
      };
    });

    return { success: true, data: { user_id: userId, assignments: result } };
  }
}

// ─── Billing ──────────────────────────────────────────────────────────────────

export interface BillingOverview {
  organization_id: string;
  plan_name: string;
  enabled_modules: string[];
  limits: Record<string, unknown>;
  updated_at: string;
}

export class OrgBillingService {
  static async getBillingOverview(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<BillingOverview>> {
    const { data, error } = await supabase
      .from("organization_entitlements")
      .select(
        "organization_id, plan_id, enabled_modules, limits, updated_at, subscription_plans(name)"
      )
      .eq("organization_id", orgId)
      .maybeSingle();

    if (error) return { success: false, error: error.message };
    if (!data) return { success: false, error: "Entitlements not found for organization" };

    const planRow = data.subscription_plans as { name: string } | { name: string }[] | null;
    const planName = Array.isArray(planRow) ? (planRow[0]?.name ?? "") : (planRow?.name ?? "");

    return {
      success: true,
      data: {
        organization_id: data.organization_id,
        plan_name: planName,
        enabled_modules: (data.enabled_modules as string[]) ?? [],
        limits: (data.limits as Record<string, unknown>) ?? {},
        updated_at: data.updated_at,
      },
    };
  }
}

// ─── Positions ────────────────────────────────────────────────────────────────

export interface OrgPosition {
  id: string;
  org_id: string;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  deleted_at: string | null;
}

export interface OrgPositionAssignment {
  id: string;
  org_id: string;
  user_id: string;
  position_id: string;
  branch_id: string | null;
  created_at: string;
  created_by: string | null;
  deleted_at: string | null;
  // Joined
  position_name: string | null;
  user_email: string | null;
  user_first_name: string | null;
  user_last_name: string | null;
}

export interface CreatePositionInput {
  name: string;
  description?: string | null;
}

export class OrgPositionsService {
  static async listPositions(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<OrgPosition[]>> {
    const { data, error } = await supabase
      .from("org_positions")
      .select("id, org_id, name, description, created_at, updated_at, created_by, deleted_at")
      .eq("org_id", orgId)
      .is("deleted_at", null)
      .order("name", { ascending: true });

    if (error) return { success: false, error: error.message };
    return { success: true, data: data ?? [] };
  }

  static async createPosition(
    supabase: SupabaseClient,
    orgId: string,
    createdBy: string,
    input: CreatePositionInput
  ): Promise<ServiceResult<OrgPosition>> {
    const { data, error } = await supabase
      .from("org_positions")
      .insert({
        org_id: orgId,
        name: input.name,
        description: input.description ?? null,
        created_by: createdBy,
      })
      .select("id, org_id, name, description, created_at, updated_at, created_by, deleted_at")
      .maybeSingle();

    if (error) return { success: false, error: error.message };
    if (!data) return { success: false, error: "Position creation failed" };
    return { success: true, data };
  }

  static async updatePosition(
    supabase: SupabaseClient,
    positionId: string,
    orgId: string,
    input: Partial<CreatePositionInput>
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase
      .from("org_positions")
      .update({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", positionId)
      .eq("org_id", orgId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return { success: true, data: undefined };
  }

  static async deletePosition(
    supabase: SupabaseClient,
    positionId: string,
    orgId: string
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase
      .from("org_positions")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", positionId)
      .eq("org_id", orgId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return { success: true, data: undefined };
  }

  static async assignPosition(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    positionId: string,
    createdBy: string,
    branchId?: string | null
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase.from("org_position_assignments").insert({
      org_id: orgId,
      user_id: userId,
      position_id: positionId,
      branch_id: branchId ?? null,
      created_by: createdBy,
    });

    if (error) return { success: false, error: error.message };
    return { success: true, data: undefined };
  }

  static async removeAssignment(
    supabase: SupabaseClient,
    assignmentId: string,
    orgId: string
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase
      .from("org_position_assignments")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", assignmentId)
      .eq("org_id", orgId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return { success: true, data: undefined };
  }

  static async listAssignmentsForOrg(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<OrgPositionAssignment[]>> {
    const { data, error } = await supabase
      .from("org_position_assignments")
      .select(
        "id, org_id, user_id, position_id, branch_id, created_at, created_by, deleted_at, org_positions!inner(name)"
      )
      .eq("org_id", orgId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };

    const userIds = Array.from(new Set((data ?? []).map((a) => a.user_id)));
    const { data: users } = await supabase
      .from("users")
      .select("id, email, first_name, last_name")
      .in("id", userIds);

    const userMap = new Map((users ?? []).map((u) => [u.id, u]));

    const result: OrgPositionAssignment[] = (data ?? []).map((a) => {
      const u = userMap.get(a.user_id);
      return {
        ...a,
        position_name: (a.org_positions as any)?.name ?? null,
        user_email: u?.email ?? null,
        user_first_name: u?.first_name ?? null,
        user_last_name: u?.last_name ?? null,
      };
    });

    return { success: true, data: result };
  }
}

// ─── Branches ─────────────────────────────────────────────────────────────────

export interface OrgBranch {
  id: string;
  organization_id: string;
  branch_number: number;
  name: string;
  slug: string | null;
  public_warehouse_maps_enabled?: boolean;
  created_at: string | null;
  deleted_at: string | null;
}

export interface CreateBranchInput {
  name: string;
  slug?: string | null;
}

export class OrgBranchesService {
  static async listBranches(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<OrgBranch[]>> {
    const { data, error } = await supabase
      .from("branches")
      .select(
        "id, organization_id, branch_number, name, slug, public_warehouse_maps_enabled, created_at, deleted_at"
      )
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("branch_number", { ascending: true });

    if (error) return { success: false, error: error.message };
    return { success: true, data: data ?? [] };
  }

  static async createBranch(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateBranchInput
  ): Promise<ServiceResult<OrgBranch>> {
    const branchId = crypto.randomUUID();
    const { data: numberData, error: numberError } = await supabase.rpc(
      "reserve_organization_entity_number",
      { org_id: orgId, entity_type: "branch", entity_id: branchId }
    );
    if (numberError) return { success: false, error: numberError.message };

    const { data, error } = await supabase
      .from("branches")
      .insert({
        id: branchId,
        organization_id: orgId,
        branch_number: numberData as number,
        name: input.name,
        slug: input.slug ?? null,
      })
      .select(
        "id, organization_id, branch_number, name, slug, public_warehouse_maps_enabled, created_at, deleted_at"
      )
      .maybeSingle();

    if (error) {
      await supabase.rpc("release_organization_entity_number", {
        org_id: orgId,
        entity_type: "branch",
        entity_id: branchId,
      });
      return { success: false, error: error.message };
    }
    if (!data) return { success: false, error: "Branch creation failed" };
    return { success: true, data };
  }

  static async updateBranch(
    supabase: SupabaseClient,
    branchId: string,
    orgId: string,
    input: Partial<CreateBranchInput>
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase
      .from("branches")
      .update({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
      })
      .eq("id", branchId)
      .eq("organization_id", orgId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return { success: true, data: undefined };
  }

  static async deleteBranch(
    supabase: SupabaseClient,
    branchId: string,
    orgId: string
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase
      .from("branches")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", branchId)
      .eq("organization_id", orgId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return { success: true, data: undefined };
  }
}

// ─── Organization Entity Numbers ──────────────────────────────────────────────

export type OrganizationEntityNumberBranch = {
  id: string;
  branch_number: number;
  name: string;
  slug: string | null;
};

export type OrganizationEntityNumberParty = {
  id: string;
  counterparty_number: number;
  display_name: string;
  legal_name: string | null;
  tax_id: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  address: {
    country: string | null;
    city: string | null;
    postal_code: string | null;
    street: string | null;
    building_number: string | null;
    unit_number: string | null;
    region: string | null;
  } | null;
};

export type OrganizationEntityNumberLookup =
  | {
      entity_type: "branch";
      entity_number: number;
      branch: OrganizationEntityNumberBranch;
    }
  | {
      entity_type: "crm_party";
      entity_number: number;
      party: OrganizationEntityNumberParty;
    };

export class OrganizationEntityNumbersService {
  private static async resolveBranch(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    entityNumber: number
  ): Promise<ServiceResult<OrganizationEntityNumberLookup>> {
    const { data: branch, error: branchError } = await supabase
      .from("branches")
      .select("id, branch_number, name, slug")
      .eq("organization_id", orgId)
      .eq("id", branchId)
      .is("deleted_at", null)
      .maybeSingle();

    if (branchError) return { success: false, error: branchError.message };
    if (!branch) return { success: false, error: "Branch not found" };

    return {
      success: true,
      data: {
        entity_type: "branch",
        entity_number: entityNumber,
        branch: branch as OrganizationEntityNumberBranch,
      },
    };
  }

  static async resolveParty(
    supabase: SupabaseClient,
    orgId: string,
    partyId: string,
    entityNumber: number
  ): Promise<ServiceResult<OrganizationEntityNumberLookup>> {
    const { data: party, error: partyError } = await supabase
      .from("crm_parties")
      .select("id, counterparty_number, display_name, legal_name, tax_id, email, phone, status")
      .eq("organization_id", orgId)
      .eq("id", partyId)
      .is("deleted_at", null)
      .maybeSingle();

    if (partyError) return { success: false, error: partyError.message };
    if (!party) return { success: false, error: "Counterparty not found" };

    const { data: addresses, error: addressError } = await supabase
      .from("crm_party_addresses")
      .select(
        "address_type, is_default, country, city, postal_code, street, building_number, unit_number, region"
      )
      .eq("organization_id", orgId)
      .eq("party_id", partyId)
      .is("deleted_at", null);

    if (addressError) return { success: false, error: addressError.message };

    const typedAddresses =
      (addresses as Array<{
        address_type: string;
        is_default: boolean;
        country: string | null;
        city: string | null;
        postal_code: string | null;
        street: string | null;
        building_number: string | null;
        unit_number: string | null;
        region: string | null;
      }> | null) ?? [];
    const address =
      typedAddresses.find((item) => item.is_default) ??
      typedAddresses.find((item) => item.address_type === "registered") ??
      typedAddresses.find((item) => item.address_type === "billing") ??
      typedAddresses[0] ??
      null;

    return {
      success: true,
      data: {
        entity_type: "crm_party",
        entity_number: entityNumber,
        party: {
          ...(party as Omit<OrganizationEntityNumberParty, "address">),
          address,
        },
      },
    };
  }

  static async lookup(
    supabase: SupabaseClient,
    orgId: string,
    number: number
  ): Promise<ServiceResult<OrganizationEntityNumberLookup>> {
    const { data: registry, error: registryError } = await supabase
      .from("organization_entity_numbers")
      .select("entity_type, entity_id, number")
      .eq("organization_id", orgId)
      .eq("number", number)
      .maybeSingle();

    if (registryError) return { success: false, error: registryError.message };
    if (!registry) return { success: false, error: "Number not found" };

    const entityType = (registry as { entity_type: string }).entity_type;
    const entityId = (registry as { entity_id: string }).entity_id;
    const entityNumber = (registry as { number: number }).number;

    if (entityType === "branch") {
      return this.resolveBranch(supabase, orgId, entityId, entityNumber);
    }

    if (entityType === "crm_party") {
      return this.resolveParty(supabase, orgId, entityId, entityNumber);
    }

    return { success: false, error: "Unsupported entity number type" };
  }

  static async search(
    supabase: SupabaseClient,
    orgId: string,
    query: string | undefined,
    entityTypes: Array<"branch" | "crm_party">,
    limit = 20
  ): Promise<ServiceResult<OrganizationEntityNumberLookup[]>> {
    const normalizedQuery = query?.trim() ?? "";
    const numericQuery = /^\d+$/.test(normalizedQuery) ? Number(normalizedQuery) : null;
    const results: OrganizationEntityNumberLookup[] = [];

    if (entityTypes.includes("branch")) {
      let branchQuery = supabase
        .from("branches")
        .select("id, branch_number, name, slug")
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .order("branch_number", { ascending: true })
        .limit(limit);

      if (normalizedQuery) {
        branchQuery =
          numericQuery !== null
            ? branchQuery.or(
                `branch_number.eq.${numericQuery},name.ilike.%${normalizedQuery}%,slug.ilike.%${normalizedQuery}%`
              )
            : branchQuery.or(`name.ilike.%${normalizedQuery}%,slug.ilike.%${normalizedQuery}%`);
      }

      const { data: branches, error } = await branchQuery;
      if (error) return { success: false, error: error.message };

      for (const branch of (branches ?? []) as OrganizationEntityNumberBranch[]) {
        results.push({
          entity_type: "branch",
          entity_number: branch.branch_number,
          branch,
        });
      }
    }

    if (entityTypes.includes("crm_party")) {
      let partyQuery = supabase
        .from("crm_parties")
        .select("id, counterparty_number")
        .eq("organization_id", orgId)
        .eq("status", "active")
        .is("deleted_at", null)
        .order("counterparty_number", { ascending: true })
        .limit(limit);

      if (normalizedQuery) {
        partyQuery =
          numericQuery !== null
            ? partyQuery.or(
                `counterparty_number.eq.${numericQuery},display_name.ilike.%${normalizedQuery}%,legal_name.ilike.%${normalizedQuery}%,tax_id.ilike.%${normalizedQuery}%,email.ilike.%${normalizedQuery}%,phone.ilike.%${normalizedQuery}%`
              )
            : partyQuery.or(
                `display_name.ilike.%${normalizedQuery}%,legal_name.ilike.%${normalizedQuery}%,tax_id.ilike.%${normalizedQuery}%,email.ilike.%${normalizedQuery}%,phone.ilike.%${normalizedQuery}%`
              );
      }

      const { data: parties, error } = await partyQuery;
      if (error) return { success: false, error: error.message };

      for (const party of (parties ?? []) as Array<{ id: string; counterparty_number: number }>) {
        const resolved = await this.resolveParty(
          supabase,
          orgId,
          party.id,
          party.counterparty_number
        );
        if (resolved.success) results.push(resolved.data);
      }
    }

    return {
      success: true,
      data: results
        .sort((a, b) => a.entity_number - b.entity_number)
        .slice(0, Math.max(1, Math.min(limit, 50))),
    };
  }
}
