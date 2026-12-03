-- =============================================================================
-- platform_events: access hardening and append-only guarantee
--
-- 1. Brings the table into the authoritative migration tree (it was created by
--    apps/web/supabase/migrations/20260321000001_platform_events.sql). Every
--    statement is idempotent, so on a database that already has the table only
--    the changes below apply.
-- 2. Row access: a member reads the events they performed or that are about
--    them. Organisation-wide (or branch-wide) reading needs
--    events.org_activity.read or audit.events.read. Before this, any member
--    could read every event of the organisation straight from the API.
-- 3. Column access: ip_address and user_agent are no longer readable through the
--    API. The audit feed loads them server-side after its permission check.
-- 4. The basic org_member role no longer carries events.org_activity.read, so
--    members see their own activity only (owners and custom roles keep theirs).
-- 5. Append-only: UPDATE, DELETE and TRUNCATE are refused for every role except
--    the database owner (migrations and SECURITY DEFINER maintenance functions
--    such as admin_reset_demo_org_data). TRUNCATE grants for anon and
--    authenticated are revoked.
-- 6. Snapshot columns for later use: entity_label, target_label (display name at
--    the time of the event, so the entry stays readable after the object is
--    deleted) and source (request origin from x-client-info).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Table (no-op where it exists)
-- -----------------------------------------------------------------------------

create table if not exists public.platform_events (
  id               uuid        primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  organization_id  uuid        null references public.organizations(id) on delete set null,
  branch_id        uuid        null,
  actor_user_id    uuid        null references public.users(id) on delete set null,
  actor_type       text        not null,
  module_slug      text        not null,
  action_key       text        not null,
  entity_type      text        not null,
  entity_id        text        not null,
  target_type      text        null,
  target_id        text        null,
  metadata         jsonb       not null default '{}',
  event_tier       text        not null,
  request_id       uuid        null,
  ip_address       inet        null,
  user_agent       text        null,
  constraint platform_events_actor_type_check
    check (actor_type in ('user', 'system', 'api', 'worker', 'scheduler', 'automation')),
  constraint platform_events_event_tier_check
    check (event_tier in ('baseline', 'enhanced', 'forensic'))
);

create index if not exists pe_org_created_idx
  on public.platform_events (organization_id, created_at desc)
  where organization_id is not null;
create index if not exists pe_actor_user_idx
  on public.platform_events (actor_user_id, created_at desc)
  where actor_user_id is not null;
create index if not exists pe_action_key_idx
  on public.platform_events (action_key, created_at desc);
create index if not exists pe_entity_idx
  on public.platform_events (entity_type, entity_id, created_at desc);
create index if not exists pe_request_id_idx
  on public.platform_events (request_id)
  where request_id is not null;

-- Branch feeds filter by organisation and branch, newest first.
create index if not exists pe_org_branch_created_idx
  on public.platform_events (organization_id, branch_id, created_at desc)
  where branch_id is not null;

-- 6. Snapshot columns
alter table public.platform_events add column if not exists entity_label text null;
alter table public.platform_events add column if not exists target_label text null;
alter table public.platform_events add column if not exists source text null;

-- -----------------------------------------------------------------------------
-- 2. Row access
-- -----------------------------------------------------------------------------

alter table public.platform_events enable row level security;

-- Replaced by the two policies below (narrower: membership alone is no longer
-- enough to read the whole organisation's history).
drop policy if exists "platform_events_org_members_read" on public.platform_events;
drop policy if exists platform_events_read_own on public.platform_events;
drop policy if exists platform_events_read_org on public.platform_events;

-- Own events: performed by the viewer, or about the viewer (entity or target).
create policy platform_events_read_own
  on public.platform_events
  for select
  to authenticated
  using (
    organization_id is not null
    and (
      actor_user_id = (select auth.uid())
      or (entity_type = 'user' and entity_id = (select auth.uid())::text)
      or (target_type = 'user' and target_id = (select auth.uid())::text)
    )
    and public.is_org_member(organization_id)
  );

-- Organisation or branch activity: needs the activity or audit permission.
create policy platform_events_read_org
  on public.platform_events
  for select
  to authenticated
  using (
    organization_id is not null
    and (
      public.has_permission(organization_id, 'events.org_activity.read')
      or public.has_permission(organization_id, 'audit.events.read')
      or (
        branch_id is not null
        and public.has_branch_permission(organization_id, branch_id, 'events.org_activity.read')
      )
    )
  );

-- -----------------------------------------------------------------------------
-- 3. Column access (ip_address, user_agent stay server-side)
-- -----------------------------------------------------------------------------

revoke all on public.platform_events from anon;
revoke all on public.platform_events from authenticated;
revoke all on public.platform_events from public;

grant select (
  id, created_at, organization_id, branch_id, actor_user_id, actor_type,
  module_slug, action_key, entity_type, entity_id, target_type, target_id,
  metadata, event_tier, request_id, entity_label, target_label, source
) on public.platform_events to authenticated;

-- -----------------------------------------------------------------------------
-- 4. org_member: own activity only
-- -----------------------------------------------------------------------------

update public.role_permissions rp
set deleted_at = now()
from public.roles r, public.permissions p
where rp.role_id = r.id
  and rp.permission_id = p.id
  and r.name = 'org_member'
  and r.organization_id is null
  and p.slug = 'events.org_activity.read'
  and rp.deleted_at is null;

-- -----------------------------------------------------------------------------
-- 5. Append-only
-- -----------------------------------------------------------------------------

create or replace function public.platform_events_guard_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- The owner role covers migrations and SECURITY DEFINER maintenance
  -- functions (demo data reset, future retention purge). Everyone else,
  -- service_role included, can only insert.
  if current_user = 'postgres' then
    return coalesce(new, old);
  end if;
  raise exception 'platform_events is append-only (% refused for %)', tg_op, current_user
    using errcode = 'insufficient_privilege';
end;
$$;

drop trigger if exists platform_events_append_only on public.platform_events;
create trigger platform_events_append_only
  before update or delete on public.platform_events
  for each row execute function public.platform_events_guard_append_only();

drop trigger if exists platform_events_append_only_truncate on public.platform_events;
create trigger platform_events_append_only_truncate
  before truncate on public.platform_events
  for each statement execute function public.platform_events_guard_append_only();

comment on table public.platform_events is
  'Append-only business event log (activity feeds and audit). Insert via eventService.emit() or SECURITY DEFINER functions; UPDATE/DELETE/TRUNCATE only by the owner role.';
