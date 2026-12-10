import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { OrgMembersService } from "@/server/services/organization.service";
import type { PersonOption } from "@/components/people/people";

/** The organization's people as the notes show them (authors, sharing). */
export async function loadNotePeople(
  supabase: SupabaseClient,
  orgId: string
): Promise<PersonOption[]> {
  const members = await OrgMembersService.listMembers(supabase, orgId);
  if (!members.success) return [];
  return members.data.map((member) => ({
    user_id: member.user_id,
    name: [member.user_first_name, member.user_last_name].filter(Boolean).join(" ") || null,
    email: member.user_email,
    avatar_url: member.user_avatar_url,
  }));
}
