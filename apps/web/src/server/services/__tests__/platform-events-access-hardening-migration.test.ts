/**
 * @vitest-environment node
 *
 * The SQL was also run against a scratch PostgreSQL 16 with stubbed auth and
 * permission functions: a plain member read only own events, a holder of
 * events.org_activity.read the whole organisation, a branch grant only that
 * branch; authenticated could not read ip_address; service_role UPDATE, DELETE
 * and TRUNCATE were refused; the owner role could still delete. These checks
 * keep the file from drifting away from that.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const sql = fs.readFileSync(
  path.resolve(
    __dirname,
    "../../../../supabase-target/supabase/migrations/20261212090000_platform_events_access_hardening.sql"
  ),
  "utf8"
);

describe("platform_events access hardening migration", () => {
  it("replaces the member-wide read policy with own and permission-based policies", () => {
    expect(sql).toContain('drop policy if exists "platform_events_org_members_read"');
    expect(sql).toMatch(/create policy platform_events_read_own[\s\S]*to authenticated/);
    expect(sql).toContain("actor_user_id = (select auth.uid())");
    expect(sql).toMatch(/create policy platform_events_read_org[\s\S]*to authenticated/);
    expect(sql).toContain("public.has_permission(organization_id, 'events.org_activity.read')");
    expect(sql).toContain("public.has_permission(organization_id, 'audit.events.read')");
    expect(sql).toContain(
      "public.has_branch_permission(organization_id, branch_id, 'events.org_activity.read')"
    );
  });

  it("keeps ip_address and user_agent out of the authenticated grant", () => {
    expect(sql).toContain("revoke all on public.platform_events from authenticated;");
    expect(sql).toContain("revoke all on public.platform_events from anon;");
    const grant = sql.match(
      /grant select \(([\s\S]*?)\) on public\.platform_events to authenticated/
    );
    expect(grant).not.toBeNull();
    expect(grant![1]).not.toContain("ip_address");
    expect(grant![1]).not.toContain("user_agent");
  });

  it("refuses UPDATE, DELETE and TRUNCATE except for the owner role", () => {
    expect(sql).toContain("if current_user = 'postgres' then");
    expect(sql).toMatch(/before update or delete on public\.platform_events/);
    expect(sql).toMatch(/before truncate on public\.platform_events/);
  });

  it("removes org-wide activity reading from the basic member role only", () => {
    expect(sql).toMatch(
      /update public\.role_permissions[\s\S]*r\.name = 'org_member'[\s\S]*r\.organization_id is null[\s\S]*p\.slug = 'events\.org_activity\.read'/
    );
  });

  it("is idempotent where the table already exists", () => {
    expect(sql).toContain("create table if not exists public.platform_events");
    expect(sql).toContain("add column if not exists entity_label");
    expect(sql).toContain("drop trigger if exists platform_events_append_only");
  });
});
