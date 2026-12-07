-- Planning calendar, stage 1 (performance).
--
-- 1. The "no date" pool reads tasks, board cards and tickets WHERE due_date IS
--    NULL (and, for tasks, calendar_all_day IS NULL), newest first. The
--    existing partial indexes are on due_at IS NULL, so the planner cannot use
--    them for these reads. These indexes match the filters the services send.
-- 2. Native calendar events join the realtime publication, so an open calendar
--    sees events added or moved by someone else. RLS still decides which rows
--    each subscriber receives.

create index if not exists planning_tasks_calendar_pool_idx
  on public.planning_tasks (organization_id, updated_at desc)
  where deleted_at is null
    and due_date is null
    and calendar_all_day is null
    and status not in ('cancelled', 'completed');

create index if not exists planning_tasks_calendar_pool_title_trgm_idx
  on public.planning_tasks using gin (title gin_trgm_ops)
  where deleted_at is null
    and due_date is null
    and calendar_all_day is null
    and status not in ('cancelled', 'completed');

create index if not exists helpdesk_tickets_calendar_pool_idx
  on public.helpdesk_tickets (org_id, updated_at desc)
  where deleted_at is null
    and due_date is null
    and status not in ('cancelled', 'closed', 'resolved');

create index if not exists helpdesk_tickets_calendar_pool_title_trgm_idx
  on public.helpdesk_tickets using gin (title gin_trgm_ops)
  where deleted_at is null
    and due_date is null
    and status not in ('cancelled', 'closed', 'resolved');

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'app_calendar_events'
  ) then
    alter publication supabase_realtime add table public.app_calendar_events;
  end if;
end
$$;
