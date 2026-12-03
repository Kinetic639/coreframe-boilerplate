-- =============================================================================
-- audit.record_changes: automatic change trail for business tables
--
-- Layer 1 of the activity system. Every INSERT, UPDATE and DELETE on an enrolled
-- table writes one row here from a trigger, so nothing is missed when a new
-- server action forgets to emit an event. Curated, human-readable events stay in
-- public.platform_events (layer 2); this table answers "who changed what, when,
-- from which screen" for the record history tab and the audit module.
--
-- * Partitioned by month on changed_at. Retention is 24 months:
--   audit.maintain_partitions() creates the coming months and drops expired
--   ones. A default partition catches rows if maintenance has not run, so a
--   missing partition never blocks a business write.
-- * UPDATE rows keep only the changed columns (old and new values). Updates that
--   change nothing but ignored columns (updated_at, search vectors) are skipped.
-- * Secrets are never copied: columns named token, token_hash, password,
--   secret or api_key are dropped from every payload.
-- * Request context comes from the PostgREST headers: x-client-info (the app's
--   op= signature) and x-request-id (one id per app request, also stored on
--   the request's platform_events), plus the caller from the JWT. Service-role
--   writes name their user in x-ambra-actor.
-- * Bulk maintenance (demo data reset, imports) can switch the trigger off for
--   its own transaction with: select set_config('audit.skip', 'on', true);
-- * Nothing in the audit schema is reachable through the API. Reading goes
--   through public.audit_record_history(), which checks audit.events.read.
-- * Append-only: UPDATE, DELETE and TRUNCATE are refused for every role except
--   the owner (partition maintenance).
--
-- Enrolling a table: select audit.enable_tracking('public.<table>');
-- The list of tracked and untracked tables is checked in CI
-- (src/server/audit/tracked-tables.ts).
-- =============================================================================

create schema if not exists audit;

revoke all on schema audit from public, anon, authenticated;
grant usage on schema audit to service_role;

-- -----------------------------------------------------------------------------
-- 1. Table
-- -----------------------------------------------------------------------------

create table if not exists audit.record_changes (
  id               uuid        not null default gen_random_uuid(),
  changed_at       timestamptz not null default now(),
  organization_id  uuid        null,
  branch_id        uuid        null,
  table_name       text        not null,
  record_id        text        null,
  op               text        not null,
  actor_user_id    uuid        null,
  actor_role       text        null,
  changed_fields   text[]      null,
  old_values       jsonb       null,
  new_values       jsonb       null,
  client_info      text        null,
  request_id       text        null,
  txid             bigint      not null default txid_current(),
  constraint record_changes_pkey primary key (id, changed_at),
  constraint record_changes_op_check check (op in ('INSERT', 'UPDATE', 'DELETE'))
) partition by range (changed_at);

create table if not exists audit.record_changes_default
  partition of audit.record_changes default;

create index if not exists record_changes_record_idx
  on audit.record_changes (table_name, record_id, changed_at desc);
create index if not exists record_changes_org_idx
  on audit.record_changes (organization_id, changed_at desc);
create index if not exists record_changes_actor_idx
  on audit.record_changes (actor_user_id, changed_at desc)
  where actor_user_id is not null;

alter table audit.record_changes enable row level security;
revoke all on audit.record_changes from public, anon, authenticated, service_role;

comment on table audit.record_changes is
  'Automatic change trail (trigger-written, append-only, monthly partitions, 24 months). Read via public.audit_record_history().';

-- -----------------------------------------------------------------------------
-- 2. Partition maintenance
-- -----------------------------------------------------------------------------

-- Creates monthly partitions from the current month to p_months_ahead, moving
-- any rows the default partition caught for that month, and drops partitions
-- entirely older than p_retention_months.
create or replace function audit.maintain_partitions(
  p_months_ahead integer default 3,
  p_retention_months integer default 24
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_month   date := date_trunc('month', now())::date;
  v_lo      date;
  v_hi      date;
  v_name    text;
  v_created integer := 0;
  v_dropped integer := 0;
  v_part    record;
begin
  for i in 0 .. greatest(p_months_ahead, 0) loop
    v_lo := (v_month + make_interval(months => i))::date;
    v_hi := (v_lo + interval '1 month')::date;
    v_name := 'record_changes_' || to_char(v_lo, 'YYYY_MM');

    continue when to_regclass('audit.' || v_name) is not null;

    execute format(
      'create table audit.%I (like audit.record_changes including defaults including constraints)',
      v_name);
    execute format(
      'insert into audit.%I select * from audit.record_changes_default where changed_at >= %L and changed_at < %L',
      v_name, v_lo, v_hi);
    execute format(
      'delete from audit.record_changes_default where changed_at >= %L and changed_at < %L',
      v_lo, v_hi);
    execute format(
      'alter table audit.record_changes attach partition audit.%I for values from (%L) to (%L)',
      v_name, v_lo, v_hi);
    v_created := v_created + 1;
  end loop;

  -- Retention: drop monthly partitions whose whole range is past the cutoff.
  for v_part in
    select c.relname
      from pg_catalog.pg_inherits i
      join pg_catalog.pg_class c on c.oid = i.inhrelid
     where i.inhparent = 'audit.record_changes'::regclass
       and c.relname ~ '^record_changes_[0-9]{4}_[0-9]{2}$'
       and (to_date(substr(c.relname, 16), 'YYYY_MM') + interval '1 month')
           <= (v_month - make_interval(months => p_retention_months))
  loop
    execute format('drop table audit.%I', v_part.relname);
    v_dropped := v_dropped + 1;
  end loop;

  -- Rows the default partition caught for months already dropped.
  delete from audit.record_changes_default
   where changed_at < (v_month - make_interval(months => p_retention_months));

  return jsonb_build_object('created', v_created, 'dropped', v_dropped);
end;
$$;

revoke all on function audit.maintain_partitions(integer, integer) from public, anon, authenticated;
grant execute on function audit.maintain_partitions(integer, integer) to service_role;

select audit.maintain_partitions();

-- Monthly run (1st day, 03:15 UTC) where pg_cron is installed. Without it the
-- default partition still takes every row; only retention waits.
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'audit-record-changes-partitions',
      '15 3 1 * *',
      'select audit.maintain_partitions()'
    );
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Trigger function
-- -----------------------------------------------------------------------------

create or replace function audit.record_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old      jsonb;
  v_new      jsonb;
  v_row      jsonb;
  v_ignored  text[] := array['updated_at', 'search_vector', 'fts', 'tsv'];
  v_secret   text[] := array['token', 'token_hash', 'password', 'secret', 'api_key'];
  v_fields   text[];
  v_headers  jsonb;
  v_claims   jsonb;
begin
  if coalesce(current_setting('audit.skip', true), '') = 'on' then
    return null;
  end if;

  -- Per-table extra ignored columns come as trigger arguments.
  if tg_nargs > 0 then
    v_ignored := v_ignored || tg_argv::text[];
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    v_old := to_jsonb(old) - v_secret;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_new := to_jsonb(new) - v_secret;
  end if;
  v_row := coalesce(v_new, v_old);

  if tg_op = 'UPDATE' then
    select coalesce(array_agg(n.key order by n.key), '{}')
      into v_fields
      from jsonb_each(v_new) n
     where n.key <> all (v_ignored)
       and n.value is distinct from v_old -> n.key;

    if cardinality(v_fields) = 0 then
      return null;
    end if;

    select jsonb_object_agg(k, v_old -> k), jsonb_object_agg(k, v_new -> k)
      into v_old, v_new
      from unnest(v_fields) k;
  else
    if v_old is not null then v_old := v_old - v_ignored; end if;
    if v_new is not null then v_new := v_new - v_ignored; end if;
  end if;

  v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  v_claims  := nullif(current_setting('request.jwt.claims', true), '')::jsonb;

  insert into audit.record_changes (
    organization_id, branch_id, table_name, record_id, op,
    actor_user_id, actor_role, changed_fields, old_values, new_values,
    client_info, request_id
  ) values (
    case when v_row ->> 'organization_id' ~ '^[0-9a-f-]{36}$'
         then (v_row ->> 'organization_id')::uuid end,
    case when v_row ->> 'branch_id' ~ '^[0-9a-f-]{36}$'
         then (v_row ->> 'branch_id')::uuid end,
    tg_table_name,
    v_row ->> 'id',
    tg_op,
    case
      when v_claims ->> 'sub' ~ '^[0-9a-f-]{36}$'
        then (v_claims ->> 'sub')::uuid
      -- Service-role writes name the user they act for (server-only key, so
      -- the header cannot come from a browser).
      when v_claims ->> 'role' = 'service_role'
           and v_headers ->> 'x-ambra-actor' ~ '^[0-9a-f-]{36}$'
        then (v_headers ->> 'x-ambra-actor')::uuid
    end,
    coalesce(v_claims ->> 'role', session_user::text),
    v_fields,
    v_old,
    v_new,
    left(v_headers ->> 'x-client-info', 500),
    left(v_headers ->> 'x-request-id', 100)
  );

  return null;
end;
$$;

revoke all on function audit.record_change() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. Enrolment
-- -----------------------------------------------------------------------------

create or replace function audit.enable_tracking(
  p_table regclass,
  p_ignored_columns text[] default '{}'
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_args text := '';
begin
  if cardinality(p_ignored_columns) > 0 then
    select string_agg(quote_literal(c), ', ') into v_args from unnest(p_ignored_columns) c;
  end if;
  execute format('drop trigger if exists audit_record_changes on %s', p_table);
  execute format(
    'create trigger audit_record_changes after insert or update or delete on %s '
    'for each row execute function audit.record_change(%s)',
    p_table, v_args);
end;
$$;

create or replace function audit.disable_tracking(p_table regclass)
returns void
language plpgsql
set search_path = ''
as $$
begin
  execute format('drop trigger if exists audit_record_changes on %s', p_table);
end;
$$;

revoke all on function audit.enable_tracking(regclass, text[]) from public, anon, authenticated;
revoke all on function audit.disable_tracking(regclass) from public, anon, authenticated;

-- Tables that do not exist in this database are skipped, so the list can name
-- every business table without failing on a partial schema.
do $$
declare
  v_tracked_table text;
begin
  foreach v_tracked_table in array array[
    -- organisation and access
    'branches', 'organization_members', 'organization_profiles', 'roles',
    'invitations', 'user_permission_overrides', 'organization_entitlements',
    'organization_subscriptions', 'organization_limit_overrides',
    'organization_module_addons',
    -- warehouse structure
    'warehouse_locations', 'warehouse_location_groups', 'warehouse_location_kinds',
    'warehouse_location_label_settings', 'warehouse_layouts', 'branch_warehouses',
    'unit_warehouses',
    -- catalogue
    'inventory_products', 'inventory_variants', 'inventory_variant_codes',
    'inventory_product_identifiers', 'inventory_product_groups',
    'inventory_product_group_fields', 'inventory_product_tags', 'inventory_tags',
    'inventory_custom_fields', 'inventory_custom_field_values', 'inventory_units',
    'inventory_unit_conversions', 'inventory_product_unit_conversions',
    'inventory_tax_rates', 'inventory_suppliers', 'warehouse_item_suppliers',
    'inventory_brands', 'inventory_manufacturers', 'inventory_item_images',
    'inventory_option_groups', 'inventory_option_values',
    'inventory_variant_option_values', 'inventory_variant_costs',
    'inventory_collections', 'inventory_collection_items', 'inventory_sku_templates',
    'inventory_lots', 'inventory_serials',
    -- inventory settings and rules
    'inventory_settings', 'inventory_product_branch_settings',
    'inventory_reorder_rules', 'inventory_putaway_rules', 'inventory_movement_types',
    'inventory_movement_type_field_policies', 'inventory_movement_field_definitions',
    'inventory_movement_reasons', 'inventory_document_types',
    -- inventory documents
    'inventory_movement_headers', 'inventory_movement_lines',
    'inventory_movement_correction_lines', 'inventory_reservations',
    'inventory_reservation_lines', 'inventory_allocations',
    'inventory_allocation_lines', 'inventory_branch_transfers',
    'inventory_branch_transfer_lines', 'inventory_branch_transfer_discrepancies',
    'inventory_count_sessions', 'inventory_count_lines', 'inventory_containers',
    'inventory_container_lines', 'inventory_stock_blocks',
    'inventory_stock_block_lines', 'inventory_purchase_orders',
    'inventory_purchase_order_lines',
    -- workshop, orders, QR
    'repair_orders', 'workshop_source_documents', 'internal_orders',
    'internal_order_lines', 'qr_codes', 'qr_assignments', 'qr_settings',
    'qr_label_templates', 'qr_label_layouts', 'qr_print_batches',
    -- CRM
    'crm_parties', 'crm_party_roles', 'crm_party_addresses', 'crm_party_contacts',
    'crm_contacts',
    -- planning and calendar
    'planning_tasks', 'planning_task_checklists', 'planning_task_checklist_items',
    'planning_task_labels', 'planning_task_dependencies', 'planning_task_watchers',
    'planning_task_custom_field_values', 'planning_kanban_boards',
    'planning_kanban_columns', 'planning_kanban_cards',
    'planning_kanban_board_members', 'planning_kanban_board_labels',
    'planning_board_custom_fields', 'planning_checklist_templates',
    'planning_settings', 'app_calendars', 'app_calendar_events'
  ]
  loop
    if to_regclass('public.' || v_tracked_table) is not null then
      perform audit.enable_tracking(('public.' || v_tracked_table)::regclass);
    end if;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Reading
-- -----------------------------------------------------------------------------

-- History of one record (or of a whole organisation when p_table_name is null),
-- newest first, keyset-paginated by changed_at. Needs audit.events.read.
create or replace function public.audit_record_history(
  p_organization_id uuid,
  p_table_name text default null,
  p_record_id text default null,
  p_before timestamptz default null,
  p_limit integer default 50
)
returns table (
  id uuid,
  changed_at timestamptz,
  table_name text,
  record_id text,
  op text,
  actor_user_id uuid,
  changed_fields text[],
  old_values jsonb,
  new_values jsonb,
  client_info text,
  request_id text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_permission(p_organization_id, 'audit.events.read') then
    raise exception 'audit.events.read required' using errcode = 'insufficient_privilege';
  end if;

  return query
    select rc.id, rc.changed_at, rc.table_name, rc.record_id, rc.op, rc.actor_user_id,
           rc.changed_fields, rc.old_values, rc.new_values, rc.client_info, rc.request_id
      from audit.record_changes rc
     where rc.organization_id = p_organization_id
       and (p_table_name is null or rc.table_name = p_table_name)
       and (p_record_id is null or rc.record_id = p_record_id)
       and (p_before is null or rc.changed_at < p_before)
     order by rc.changed_at desc
     limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;

revoke all on function public.audit_record_history(uuid, text, text, timestamptz, integer) from public, anon;
grant execute on function public.audit_record_history(uuid, text, text, timestamptz, integer) to authenticated, service_role;

-- Event coverage: database writes of the last p_days days grouped by app
-- operation (x-client-info without the page path) and table, with how many of
-- those requests also emitted a platform event. Operations with writes but no
-- events are the ones still missing curated events. Service role only.
create or replace function audit.event_coverage(p_days integer default 7)
returns table (
  operation text,
  table_name text,
  op text,
  writes bigint,
  requests bigint,
  requests_with_event bigint,
  last_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with w as (
    select regexp_replace(coalesce(rc.client_info, '(none)'), '; (page|from)=[^;]*', '', 'g') as operation,
           rc.table_name, rc.op, rc.request_id, rc.changed_at
      from audit.record_changes rc
     where rc.changed_at >= now() - make_interval(days => greatest(p_days, 1))
  ),
  r as (
    select distinct w.request_id,
           exists (
             select 1 from public.platform_events pe
              where w.request_id ~ '^[0-9a-f-]{36}$'
                and pe.request_id = w.request_id::uuid
           ) as has_event
      from w
     where w.request_id is not null
  )
  select w.operation, w.table_name, w.op,
         count(*) as writes,
         count(distinct w.request_id) as requests,
         count(distinct w.request_id) filter (where r.has_event) as requests_with_event,
         max(w.changed_at) as last_at
    from w
    left join r on r.request_id = w.request_id
   group by 1, 2, 3
   order by (count(distinct w.request_id) filter (where r.has_event)) = 0 desc, count(*) desc;
$$;

revoke all on function audit.event_coverage(integer) from public, anon, authenticated;
grant execute on function audit.event_coverage(integer) to service_role;

create index if not exists pe_request_id_idx
  on public.platform_events (request_id)
  where request_id is not null;

-- -----------------------------------------------------------------------------
-- 6. Append-only
-- -----------------------------------------------------------------------------

create or replace function audit.guard_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'postgres' then
    return coalesce(new, old);
  end if;
  raise exception 'audit.record_changes is append-only (% refused for %)', tg_op, current_user
    using errcode = 'insufficient_privilege';
end;
$$;

drop trigger if exists record_changes_append_only on audit.record_changes;
create trigger record_changes_append_only
  before update or delete on audit.record_changes
  for each row execute function audit.guard_append_only();

drop trigger if exists record_changes_append_only_truncate on audit.record_changes;
create trigger record_changes_append_only_truncate
  before truncate on audit.record_changes
  for each statement execute function audit.guard_append_only();
