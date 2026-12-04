-- =============================================================================
-- Warehouse documents in the activity log, recorded by the database
--
-- Every warehouse document (PZ, WZ, MM, RW, KPZ…) is posted by a database
-- function, reached from many places: the movement form, quick receipt and
-- bin moves, putaway, receiving, internal orders, reservations, blocks,
-- repair orders. The application emitted "movement posted" from only one of
-- them, and since June that emit sent the wrong metadata and was rejected,
-- so 64 of 67 posted documents have no activity entry.
--
-- 1. A trigger on inventory_movement_headers writes the activity event when a
--    document becomes posted or reversed, whatever path posted it. The event
--    carries the request id of the HTTP request (x-request-id), so it joins
--    the database change trail of the same request. A failure to write the
--    event never blocks the posting: it is logged as a warning.
-- 2. Backfill: posted and reversed documents without an event get one, dated
--    when they were posted / reversed.
--
-- The application no longer emits these two events itself (same release).
-- =============================================================================

create or replace function public.inventory_movement_activity_event()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_key     text;
  v_actor   uuid;
  v_number  text;
  v_headers jsonb;
  v_request uuid;
begin
  if new.status = 'posted'
     and new.original_movement_id is null
     and (tg_op = 'INSERT' or old.status is distinct from 'posted') then
    v_key := 'warehouse.inventory.movement.posted';
    v_actor := coalesce(new.posted_by, new.created_by);
  elsif new.status = 'reversed'
     and tg_op = 'UPDATE'
     and old.status is distinct from 'reversed' then
    v_key := 'warehouse.inventory.movement.reversed';
    v_actor := coalesce(new.reversed_by, new.posted_by);
  else
    return null;
  end if;

  v_number := coalesce(new.document_number, new.draft_number, '');
  if v_actor is not null and not exists (select 1 from public.users where id = v_actor) then
    v_actor := null;
  end if;

  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;
  if v_headers ->> 'x-request-id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_request := (v_headers ->> 'x-request-id')::uuid;
  end if;

  begin
    insert into public.platform_events (
      organization_id, branch_id, actor_user_id, actor_type, module_slug,
      action_key, entity_type, entity_id, metadata, event_tier, request_id,
      entity_label
    ) values (
      new.organization_id,
      new.branch_id,
      v_actor,
      case when v_actor is null then 'system' else 'user' end,
      'warehouse',
      v_key,
      'inventory_movement',
      new.id::text,
      jsonb_build_object(
        'movement_id', new.id,
        'movement_number', v_number,
        'status', new.status,
        'movement_type_code', new.movement_type_code
      ),
      case when v_key = 'warehouse.inventory.movement.reversed' then 'enhanced' else 'baseline' end,
      v_request,
      nullif(v_number, '')
    );
  exception when others then
    raise warning 'activity event for movement % not recorded: %', new.id, sqlerrm;
  end;

  return null;
end;
$$;

revoke all on function public.inventory_movement_activity_event() from public, anon, authenticated;

drop trigger if exists inventory_movement_activity_event on public.inventory_movement_headers;
create trigger inventory_movement_activity_event
  after insert or update of status on public.inventory_movement_headers
  for each row execute function public.inventory_movement_activity_event();

-- -----------------------------------------------------------------------------
-- 2. Backfill
-- -----------------------------------------------------------------------------

insert into public.platform_events (
  created_at, organization_id, branch_id, actor_user_id, actor_type, module_slug,
  action_key, entity_type, entity_id, metadata, event_tier, entity_label
)
select
  coalesce(h.posted_at, h.created_at),
  h.organization_id,
  h.branch_id,
  u.id,
  case when u.id is null then 'system' else 'user' end,
  'warehouse',
  'warehouse.inventory.movement.posted',
  'inventory_movement',
  h.id::text,
  jsonb_build_object(
    'movement_id', h.id,
    'movement_number', coalesce(h.document_number, h.draft_number, ''),
    'status', 'posted',
    'movement_type_code', h.movement_type_code
  ),
  'baseline',
  nullif(coalesce(h.document_number, h.draft_number, ''), '')
from public.inventory_movement_headers h
left join public.users u on u.id = coalesce(h.posted_by, h.created_by)
where h.status in ('posted', 'reversed')
  and h.original_movement_id is null
  and h.deleted_at is null
  and not exists (
    select 1 from public.platform_events e
    where e.action_key = 'warehouse.inventory.movement.posted'
      and e.entity_id = h.id::text
  );

insert into public.platform_events (
  created_at, organization_id, branch_id, actor_user_id, actor_type, module_slug,
  action_key, entity_type, entity_id, metadata, event_tier, entity_label
)
select
  coalesce(h.reversed_at, h.updated_at),
  h.organization_id,
  h.branch_id,
  u.id,
  case when u.id is null then 'system' else 'user' end,
  'warehouse',
  'warehouse.inventory.movement.reversed',
  'inventory_movement',
  h.id::text,
  jsonb_build_object(
    'movement_id', h.id,
    'movement_number', coalesce(h.document_number, h.draft_number, ''),
    'status', 'reversed',
    'movement_type_code', h.movement_type_code
  ),
  'enhanced',
  nullif(coalesce(h.document_number, h.draft_number, ''), '')
from public.inventory_movement_headers h
left join public.users u on u.id = coalesce(h.reversed_by, h.posted_by)
where h.status = 'reversed'
  and h.deleted_at is null
  and not exists (
    select 1 from public.platform_events e
    where e.action_key = 'warehouse.inventory.movement.reversed'
      and e.entity_id = h.id::text
  );
