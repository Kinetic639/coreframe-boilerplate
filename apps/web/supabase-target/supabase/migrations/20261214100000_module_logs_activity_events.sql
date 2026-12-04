-- =============================================================================
-- Module histories in the activity log
--
-- Planning tasks, helpdesk tickets, stock blocks and reservations keep their
-- own history tables. Their entries now also reach the activity log
-- (platform_events), so the personal, organization and audit feeds show them:
--
--   planning_task_activity        -> planning.task.activity
--   helpdesk_ticket_activity      -> helpdesk.ticket.activity
--   inventory_stock_block_events  -> warehouse.inventory.stock_block.activity
--   inventory_reservation_events  -> warehouse.inventory.reservation.activity
--
-- planning_kanban_card_activity is not mirrored: every card change is also
-- written to planning_task_activity.
--
-- Several history rows written by one action (one per reserved line, one per
-- blocked line) become one activity entry: an entry with the same object,
-- kind, actor and transaction time is not written twice.
--
-- A failure to write the activity entry never blocks the action: it is
-- logged as a warning. Existing history is backfilled with its own dates.
-- =============================================================================

create or replace function public.activity_log_mirror(
  p_organization_id uuid,
  p_branch_id       uuid,
  p_actor_user_id   uuid,
  p_module_slug     text,
  p_action_key      text,
  p_entity_type     text,
  p_entity_id       text,
  p_metadata        jsonb,
  p_entity_label    text,
  p_created_at      timestamptz
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor   uuid := p_actor_user_id;
  v_headers jsonb;
  v_request uuid;
begin
  if v_actor is not null and not exists (select 1 from public.users where id = v_actor) then
    v_actor := null;
  end if;

  if exists (
    select 1 from public.platform_events e
    where e.action_key = p_action_key
      and e.entity_type = p_entity_type
      and e.entity_id = p_entity_id
      and e.created_at = p_created_at
      and e.actor_user_id is not distinct from v_actor
      and e.metadata ->> 'activity' is not distinct from p_metadata ->> 'activity'
  ) then
    return;
  end if;

  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;
  if v_headers ->> 'x-request-id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_request := (v_headers ->> 'x-request-id')::uuid;
  end if;

  insert into public.platform_events (
    created_at, organization_id, branch_id, actor_user_id, actor_type, module_slug,
    action_key, entity_type, entity_id, metadata, event_tier, request_id, entity_label
  ) values (
    p_created_at,
    p_organization_id,
    p_branch_id,
    v_actor,
    case when v_actor is null then 'system' else 'user' end,
    p_module_slug,
    p_action_key,
    p_entity_type,
    p_entity_id,
    jsonb_strip_nulls(p_metadata),
    'baseline',
    v_request,
    nullif(p_entity_label, '')
  );
exception when others then
  raise warning 'activity entry % for % % not recorded: %',
    p_action_key, p_entity_type, p_entity_id, sqlerrm;
end;
$$;

revoke all on function public.activity_log_mirror(
  uuid, uuid, uuid, text, text, text, text, jsonb, text, timestamptz
) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Planning tasks
-- -----------------------------------------------------------------------------

create or replace function public.planning_task_activity_mirror()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_task record;
begin
  select t.title, t.task_number, t.branch_id into v_task
    from public.planning_tasks t where t.id = new.task_id;
  perform public.activity_log_mirror(
    new.organization_id,
    coalesce(new.branch_id, v_task.branch_id),
    new.actor_id,
    'planning',
    'planning.task.activity',
    'planning_task',
    new.task_id::text,
    jsonb_build_object(
      'activity', new.activity_type,
      'name', v_task.title,
      'task_number', v_task.task_number
    ),
    v_task.title,
    new.created_at
  );
  return null;
end;
$$;

drop trigger if exists planning_task_activity_mirror on public.planning_task_activity;
create trigger planning_task_activity_mirror
  after insert on public.planning_task_activity
  for each row execute function public.planning_task_activity_mirror();

-- -----------------------------------------------------------------------------
-- Helpdesk tickets
-- -----------------------------------------------------------------------------

create or replace function public.helpdesk_ticket_activity_mirror()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ticket record;
begin
  select t.title, t.ticket_number, t.branch_id into v_ticket
    from public.helpdesk_tickets t where t.id = new.ticket_id;
  perform public.activity_log_mirror(
    new.org_id,
    v_ticket.branch_id,
    new.actor_id,
    'help-desk',
    'helpdesk.ticket.activity',
    'helpdesk_ticket',
    new.ticket_id::text,
    jsonb_build_object(
      'activity', new.event_type,
      'name', v_ticket.title,
      'ticket_number', v_ticket.ticket_number
    ),
    v_ticket.title,
    new.created_at
  );
  return null;
end;
$$;

drop trigger if exists helpdesk_ticket_activity_mirror on public.helpdesk_ticket_activity;
create trigger helpdesk_ticket_activity_mirror
  after insert on public.helpdesk_ticket_activity
  for each row execute function public.helpdesk_ticket_activity_mirror();

-- -----------------------------------------------------------------------------
-- Stock blocks
-- -----------------------------------------------------------------------------

create or replace function public.stock_block_event_mirror()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_block record;
begin
  select b.block_number, b.reason_code into v_block
    from public.inventory_stock_blocks b where b.id = new.block_id;
  perform public.activity_log_mirror(
    new.organization_id,
    new.branch_id,
    new.actor_user_id,
    'warehouse',
    'warehouse.inventory.stock_block.activity',
    'inventory_stock_block',
    new.block_id::text,
    jsonb_build_object(
      'activity', new.event_type,
      'code', v_block.block_number,
      'reason_code', v_block.reason_code
    ),
    v_block.block_number,
    new.created_at
  );
  return null;
end;
$$;

drop trigger if exists stock_block_event_mirror on public.inventory_stock_block_events;
create trigger stock_block_event_mirror
  after insert on public.inventory_stock_block_events
  for each row execute function public.stock_block_event_mirror();

-- -----------------------------------------------------------------------------
-- Reservations (shown on the repair order they serve, when there is one)
-- -----------------------------------------------------------------------------

create or replace function public.reservation_event_mirror()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res record;
  v_is_order boolean;
begin
  select r.reservation_number, r.reference_type, r.reference_id, r.reference_number into v_res
    from public.inventory_reservations r where r.id = new.reservation_id;
  v_is_order := v_res.reference_type = 'repair_order' and v_res.reference_id is not null;
  perform public.activity_log_mirror(
    new.organization_id,
    new.branch_id,
    new.actor_user_id,
    'warehouse',
    'warehouse.inventory.reservation.activity',
    case when v_is_order then 'repair_order' else 'inventory_reservation' end,
    case when v_is_order then v_res.reference_id::text else new.reservation_id::text end,
    jsonb_build_object(
      'activity', new.event_type,
      'reservation_number', v_res.reservation_number,
      'reference_type', v_res.reference_type,
      'reference_number', v_res.reference_number,
      -- the label of a reservation that serves no repair order
      'code', case when v_is_order then null else v_res.reservation_number end
    ),
    case when v_is_order then v_res.reference_number else v_res.reservation_number end,
    new.created_at
  );
  return null;
end;
$$;

drop trigger if exists reservation_event_mirror on public.inventory_reservation_events;
create trigger reservation_event_mirror
  after insert on public.inventory_reservation_events
  for each row execute function public.reservation_event_mirror();

revoke all on function public.planning_task_activity_mirror() from public, anon, authenticated;
revoke all on function public.helpdesk_ticket_activity_mirror() from public, anon, authenticated;
revoke all on function public.stock_block_event_mirror() from public, anon, authenticated;
revoke all on function public.reservation_event_mirror() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Backfill (oldest first, through the same function, so duplicates fold)
-- -----------------------------------------------------------------------------

do $$
declare
  r record;
begin
  for r in
    select a.*, t.title, t.task_number, t.branch_id as task_branch_id
      from public.planning_task_activity a
      left join public.planning_tasks t on t.id = a.task_id
     order by a.created_at
  loop
    perform public.activity_log_mirror(
      r.organization_id, coalesce(r.branch_id, r.task_branch_id), r.actor_id,
      'planning', 'planning.task.activity', 'planning_task', r.task_id::text,
      jsonb_build_object('activity', r.activity_type, 'name', r.title, 'task_number', r.task_number),
      r.title, r.created_at
    );
  end loop;

  for r in
    select a.*, t.title, t.ticket_number, t.branch_id as ticket_branch_id
      from public.helpdesk_ticket_activity a
      left join public.helpdesk_tickets t on t.id = a.ticket_id
     order by a.created_at
  loop
    perform public.activity_log_mirror(
      r.org_id, r.ticket_branch_id, r.actor_id,
      'help-desk', 'helpdesk.ticket.activity', 'helpdesk_ticket', r.ticket_id::text,
      jsonb_build_object('activity', r.event_type, 'name', r.title, 'ticket_number', r.ticket_number),
      r.title, r.created_at
    );
  end loop;

  for r in
    select e.*, b.block_number, b.reason_code
      from public.inventory_stock_block_events e
      left join public.inventory_stock_blocks b on b.id = e.block_id
     order by e.created_at
  loop
    perform public.activity_log_mirror(
      r.organization_id, r.branch_id, r.actor_user_id,
      'warehouse', 'warehouse.inventory.stock_block.activity', 'inventory_stock_block', r.block_id::text,
      jsonb_build_object('activity', r.event_type, 'code', r.block_number, 'reason_code', r.reason_code),
      r.block_number, r.created_at
    );
  end loop;

  for r in
    select e.*, v.reservation_number, v.reference_type, v.reference_id, v.reference_number,
           (v.reference_type = 'repair_order' and v.reference_id is not null) as is_order
      from public.inventory_reservation_events e
      left join public.inventory_reservations v on v.id = e.reservation_id
     order by e.created_at
  loop
    perform public.activity_log_mirror(
      r.organization_id, r.branch_id, r.actor_user_id,
      'warehouse', 'warehouse.inventory.reservation.activity',
      case when r.is_order then 'repair_order' else 'inventory_reservation' end,
      case when r.is_order then r.reference_id::text else r.reservation_id::text end,
      jsonb_build_object(
        'activity', r.event_type,
        'reservation_number', r.reservation_number,
        'reference_type', r.reference_type,
        'reference_number', r.reference_number,
        'code', case when r.is_order then null else r.reservation_number end
      ),
      case when r.is_order then r.reference_number else r.reservation_number end,
      r.created_at
    );
  end loop;
end;
$$;
