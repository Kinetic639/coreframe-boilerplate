-- =============================================================================
-- Branch transfers (MM / MMJ) and internal orders (ZW) in the activity log
--
-- Both are created and moved along by database functions reached from many
-- places (the movement editor, internal orders, repair orders, counts,
-- blocks). The application recorded a transfer only from the old transfer
-- screen and never recorded an internal order: 82 orders have no entry.
--
-- 1. Triggers write the activity entry whatever path made the change:
--      inventory_branch_transfers  created, sent, accepted (or partly),
--                                  declined, cancelled
--      internal_orders             created, completed, cancelled,
--                                  external (AutoStacja) number set
--    The actor is the user named on the row (sent_by, accepted_by, …) or the
--    signed-in user of the request. Entries go through activity_log_mirror()
--    (20261214100000): it attaches the request id, maps an unknown actor to
--    a system entry and only warns when the entry cannot be written.
-- 2. Backfill, dated when each step happened.
--
-- The application no longer records transfer events itself (same release).
-- =============================================================================

create or replace function public.branch_transfer_activity_event()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_keys   text[] := '{}';
  v_key    text;
  v_actor  uuid;
  v_branch uuid;
begin
  if tg_op = 'INSERT' then
    v_keys := array['warehouse.inventory.branch_transfer.created'];
    if new.status = 'in_transit' then
      v_keys := v_keys || 'warehouse.inventory.branch_transfer.sent'::text;
    end if;
  elsif new.status is distinct from old.status then
    v_keys := array[case new.status
      when 'in_transit'         then 'warehouse.inventory.branch_transfer.sent'
      when 'accepted'           then 'warehouse.inventory.branch_transfer.accepted'
      when 'partially_accepted' then 'warehouse.inventory.branch_transfer.accepted'
      when 'declined'           then 'warehouse.inventory.branch_transfer.declined'
      when 'cancelled'          then 'warehouse.inventory.branch_transfer.cancelled'
    end];
  end if;

  foreach v_key in array v_keys loop
    continue when v_key is null;
    v_actor := case v_key
      when 'warehouse.inventory.branch_transfer.sent'      then coalesce(new.sent_by, auth.uid())
      when 'warehouse.inventory.branch_transfer.accepted'  then coalesce(new.accepted_by, auth.uid())
      when 'warehouse.inventory.branch_transfer.declined'  then coalesce(new.declined_by, auth.uid())
      when 'warehouse.inventory.branch_transfer.cancelled' then coalesce(new.cancelled_by, auth.uid())
      else auth.uid()
    end;
    v_branch := case
      when v_key in ('warehouse.inventory.branch_transfer.accepted',
                     'warehouse.inventory.branch_transfer.declined')
        then coalesce(new.destination_branch_id, new.source_branch_id)
      else new.source_branch_id
    end;
    perform public.activity_log_mirror(
      new.organization_id,
      v_branch,
      v_actor,
      'warehouse',
      v_key,
      'inventory_branch_transfer',
      new.id::text,
      public.branch_transfer_activity_metadata(new, v_key),
      new.transfer_number,
      now()
    );
  end loop;
  return null;
end;
$$;

create or replace function public.branch_transfer_activity_metadata(
  t public.inventory_branch_transfers,
  p_key text
) returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'transfer_id', t.id,
    'transfer_number', t.transfer_number,
    'source_branch_id', t.source_branch_id,
    'destination_branch_id', t.destination_branch_id,
    'partial', case when p_key = 'warehouse.inventory.branch_transfer.accepted'
                    then t.status = 'partially_accepted' end,
    'has_reason', case when p_key = 'warehouse.inventory.branch_transfer.cancelled'
                       then t.cancel_reason is not null end,
    'has_decline_reason', case when p_key = 'warehouse.inventory.branch_transfer.declined'
                               then t.decline_reason is not null end
  );
$$;

drop trigger if exists branch_transfer_activity_event on public.inventory_branch_transfers;
create trigger branch_transfer_activity_event
  after insert or update of status on public.inventory_branch_transfers
  for each row execute function public.branch_transfer_activity_event();

-- -----------------------------------------------------------------------------
-- Internal orders
-- -----------------------------------------------------------------------------

create or replace function public.internal_order_activity_event()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_keys  text[] := '{}';
  v_key   text;
  v_actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    v_keys := array['warehouse.internal_order.created'];
    v_actor := coalesce(new.created_by, v_actor);
  else
    if new.status is distinct from old.status and new.status in ('completed', 'cancelled') then
      v_keys := v_keys || ('warehouse.internal_order.' || new.status);
    end if;
    if new.external_number is distinct from old.external_number
       and nullif(new.external_number, '') is not null then
      v_keys := v_keys || 'warehouse.internal_order.external_number_set'::text;
    end if;
  end if;

  foreach v_key in array v_keys loop
    perform public.activity_log_mirror(
      new.organization_id,
      new.branch_id,
      v_actor,
      'warehouse',
      v_key,
      'internal_order',
      new.id::text,
      jsonb_build_object(
        'internal_order_id', new.id,
        'code', new.order_number,
        'external_number', new.external_number,
        'repair_order_id', new.repair_order_id
      ),
      new.order_number,
      case when tg_op = 'INSERT' then new.created_at else now() end
    );
  end loop;
  return null;
end;
$$;

drop trigger if exists internal_order_activity_event on public.internal_orders;
create trigger internal_order_activity_event
  after insert or update of status, external_number on public.internal_orders
  for each row execute function public.internal_order_activity_event();

revoke all on function public.branch_transfer_activity_event() from public, anon, authenticated;
revoke all on function public.branch_transfer_activity_metadata(public.inventory_branch_transfers, text)
  from public, anon, authenticated;
revoke all on function public.internal_order_activity_event() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Backfill (a step that already has an entry is skipped)
-- -----------------------------------------------------------------------------

do $$
declare
  r record;
begin
  for r in select * from public.internal_orders o
            where not exists (
              select 1 from public.platform_events e
               where e.action_key = 'warehouse.internal_order.created'
                 and e.entity_id = o.id::text)
            order by o.created_at
  loop
    perform public.activity_log_mirror(
      r.organization_id, r.branch_id, r.created_by, 'warehouse',
      'warehouse.internal_order.created', 'internal_order', r.id::text,
      jsonb_build_object(
        'internal_order_id', r.id,
        'code', r.order_number,
        'external_number', r.external_number,
        'repair_order_id', r.repair_order_id
      ),
      r.order_number, r.created_at
    );
  end loop;

  for r in
    select t, s.key, s.actor, s.at, s.branch
      from public.inventory_branch_transfers t
      cross join lateral (values
        ('warehouse.inventory.branch_transfer.sent', t.sent_by, t.sent_at, t.source_branch_id),
        ('warehouse.inventory.branch_transfer.accepted', t.accepted_by, t.accepted_at,
           coalesce(t.destination_branch_id, t.source_branch_id)),
        ('warehouse.inventory.branch_transfer.declined', t.declined_by, t.declined_at,
           coalesce(t.destination_branch_id, t.source_branch_id)),
        ('warehouse.inventory.branch_transfer.cancelled', t.cancelled_by, t.cancelled_at, t.source_branch_id)
      ) as s(key, actor, at, branch)
     where s.at is not null
       and t.deleted_at is null
       and not exists (
         select 1 from public.platform_events e
          where e.action_key = s.key and e.entity_id = t.id::text)
     order by s.at
  loop
    perform public.activity_log_mirror(
      (r.t).organization_id, r.branch, r.actor, 'warehouse', r.key,
      'inventory_branch_transfer', (r.t).id::text,
      public.branch_transfer_activity_metadata(r.t, r.key),
      (r.t).transfer_number, r.at
    );
  end loop;
end;
$$;
