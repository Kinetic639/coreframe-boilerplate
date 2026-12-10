import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ContactDirectoryParty,
  ContactDirectoryFilter,
  ContactDirectoryPage,
  ContactDirectoryRow,
} from "@/lib/contacts/types";
import { OrgMemberPublicProfileService } from "./org-member-public-profile.service";
import type { ServiceResult } from "./organization.service";

type RpcRow = ContactDirectoryRow & { avatar_path: string | null; created_at: string | null };
type RpcResult = {
  rows: RpcRow[];
  total: number;
  member_count: number;
  external_count: number;
  tag_options?: string[];
};

export interface ContactDirectoryListInput {
  kind?: ContactDirectoryFilter;
  search?: string | null;
  descending?: boolean;
  page?: number;
  pageSize?: number;
  /** Only external contacts with all of these tags. */
  tags?: string[];
}

/**
 * Employees + external contacts in one list. Employees come live from their
 * profiles (every member of the organization may see them); external contacts
 * come through the RLS of crm_contacts (crm.contacts.read). Avatars of
 * employees are signed here, after the viewer was authorized.
 */
export class ContactsDirectoryService {
  static async list(
    supabase: SupabaseClient,
    orgId: string,
    input: ContactDirectoryListInput = {}
  ): Promise<ServiceResult<ContactDirectoryPage>> {
    const page = Math.max(input.page ?? 1, 1);
    const pageSize = Math.min(Math.max(input.pageSize ?? 50, 1), 200);
    const { data, error } = await supabase.rpc("contacts_directory", {
      p_org: orgId,
      p_kind: input.kind ?? "all",
      p_search: input.search?.trim() || null,
      p_desc: input.descending ?? false,
      p_limit: pageSize,
      p_offset: (page - 1) * pageSize,
      // Sent only when filtering, so the list works with the function
      // before migration 20261231090000 too.
      ...(input.tags?.length ? { p_tags: input.tags } : {}),
    });
    if (error) return { success: false, error: error.message };

    const result = (data ?? {
      rows: [],
      total: 0,
      member_count: 0,
      external_count: 0,
    }) as RpcResult;
    return {
      success: true,
      data: {
        rows: await this.withAvatars(supabase, orgId, result.rows ?? []),
        totalCount: result.total ?? 0,
        page,
        pageSize,
        memberCount: result.member_count ?? 0,
        externalCount: result.external_count ?? 0,
        tagOptions: result.tag_options ?? [],
      },
    };
  }

  /** One row by its key (`member:<user id>` or a contact id); null when not visible */
  static async getByKey(
    supabase: SupabaseClient,
    orgId: string,
    key: string
  ): Promise<ServiceResult<ContactDirectoryRow | null>> {
    const { data, error } = await supabase.rpc("contacts_directory", {
      p_org: orgId,
      p_key: key,
      p_limit: 1,
    });
    if (error) return { success: false, error: error.message };
    const rows = await this.withAvatars(
      supabase,
      orgId,
      ((data as RpcResult)?.rows ?? []).slice(0, 1)
    );
    return { success: true, data: rows[0] ?? null };
  }

  /** The counterparties of the page's contacts, in one query. */
  private static async partiesOf(
    supabase: SupabaseClient,
    orgId: string,
    rows: RpcRow[]
  ): Promise<Map<string, ContactDirectoryParty[]>> {
    const ids = [...new Set(rows.flatMap((row) => (row.contact_id ? [row.contact_id] : [])))];
    const byContact = new Map<string, ContactDirectoryParty[]>();
    if (!ids.length) return byContact;
    const { data } = await supabase
      .from("crm_party_contacts")
      .select("contact_id, party_id, relationship_type, is_primary, crm_parties(display_name)")
      .eq("organization_id", orgId)
      .in("contact_id", ids)
      .is("deleted_at", null)
      .order("is_primary", { ascending: false });
    for (const link of (data ?? []) as unknown as Array<{
      contact_id: string;
      party_id: string;
      relationship_type: string;
      is_primary: boolean;
      crm_parties: { display_name: string } | { display_name: string }[] | null;
    }>) {
      const party = Array.isArray(link.crm_parties) ? link.crm_parties[0] : link.crm_parties;
      if (!party) continue;
      const list = byContact.get(link.contact_id) ?? [];
      list.push({
        party_id: link.party_id,
        name: party.display_name,
        relationship_type: link.relationship_type,
        is_primary: link.is_primary,
      });
      byContact.set(link.contact_id, list);
    }
    return byContact;
  }

  private static async withAvatars(
    supabase: SupabaseClient,
    orgId: string,
    rows: RpcRow[]
  ): Promise<ContactDirectoryRow[]> {
    const memberIds = rows.flatMap((row) =>
      row.kind === "member" && row.user_id ? [row.user_id] : []
    );
    // Avatars and counterparties are read at the same time.
    const [profiles, parties] = await Promise.all([
      memberIds.length
        ? OrgMemberPublicProfileService.listProfiles(supabase, orgId, memberIds)
        : Promise.resolve(null),
      this.partiesOf(supabase, orgId, rows),
    ]);
    const avatarByUser = new Map<string, string | null>(
      (profiles?.success ? profiles.data : []).map((profile) => [
        profile.user_id,
        profile.avatar_url,
      ])
    );

    return rows.map(({ avatar_path: _path, created_at: _created, ...row }) => ({
      ...row,
      // Names typed with stray spaces ("Marcin  Kowalski")
      display_name: row.display_name.replace(/\s+/g, " ").trim(),
      avatar_url:
        row.kind === "member" && row.user_id ? (avatarByUser.get(row.user_id) ?? null) : null,
      parties: row.contact_id ? (parties.get(row.contact_id) ?? []) : [],
    }));
  }
}
