-- =============================================================================
-- audit.record_changes: tables without organization_id, child records
--
-- 20261212100000_audit_record_changes enrolled the tables that carry
-- organization_id. Permissions, repair order lines, attachments, comments,
-- helpdesk and a few others keep the organisation elsewhere (org_id column, a
-- parent row, or the role scope) and were left out. This migration:
--
-- 1. Lets a table name how its organisation is found, as trigger options:
--      'org=<column>:<table>'    organisation of the parent row <table>.id = <column>
--      'org_scope'               user_role_assignments: scope 'org' -> scope_id,
--                                scope 'branch' -> the branch's organisation
--      'org_self'                organizations: the row's own id
--    The org_id column is read like organization_id without an option.
-- 2. Records the parent record ('parent=<column>:<table>'), so the history of a
--    repair order also lists changes of its lines, and a ticket's history its
--    assignees and comments. public.audit_record_history() returns them.
-- 3. Enrols the remaining business tables (see src/server/audit/tracked-tables.ts).
--
-- Any other trigger option is a column to ignore, as before.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Parent record columns
-- -----------------------------------------------------------------------------

alter table audit.record_changes add column if not exists parent_table text null;
alter table audit.record_changes add column if not exists parent_id text null;

create index if not exists record_changes_parent_idx
  on audit.record_changes (parent_table, parent_id, changed_at desc)
  where parent_table is not null;

-- -----------------------------------------------------------------------------
-- 2. Organisation of a parent row
-- -----------------------------------------------------------------------------

-- Organisation of public.<p_table> row p_id (organization_id or org_id column).
-- Null when the row or the column does not exist.
create or replace function audit.org_of(p_table text, p_id text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org text;
begin
  if p_id is null or p_id !~ '^[0-9a-f-]{36}$' or to_regclass('public.' || quote_ident(p_table)) is null then
    return null;
  end if;
  execute format(
    'select coalesce(to_jsonb(t) ->> ''organization_id'', to_jsonb(t) ->> ''org_id'') from public.%I t where t.id = $1::uuid',
    p_table)
    into v_org using p_id;
  return case when v_org ~ '^[0-9a-f-]{36}$' then v_org::uuid end;
exception when others then
  -- Never block a business write because the organisation could not be read.
  return null;
end;
$$;

revoke all on function audit.org_of(text, text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Trigger function (replaces the one from 20261212100000)
-- -----------------------------------------------------------------------------

create or replace function audit.record_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old       jsonb;
  v_new       jsonb;
  v_row       jsonb;
  v_ignored   text[] := array['updated_at', 'search_vector', 'fts', 'tsv'];
  v_secret    text[] := array['token', 'token_hash', 'password', 'secret', 'api_key'];
  v_fields    text[];
  v_headers   jsonb;
  v_claims    jsonb;
  v_arg       text;
  v_org       uuid;
  v_org_rule  text;
  v_parent    text;
  v_parent_id text;
begin
  if coalesce(current_setting('audit.skip', true), '') = 'on' then
    return null;
  end if;

  -- Options: org=<col>:<table>, org_scope, org_self, parent=<col>:<table>;
  -- anything else is a column to ignore.
  if tg_nargs > 0 then
    foreach v_arg in array tg_argv loop
      if v_arg like 'org=%' or v_arg in ('org_scope', 'org_self') then
        v_org_rule := v_arg;
      elsif v_arg like 'parent=%' then
        v_parent := substr(v_arg, 8);
      else
        v_ignored := v_ignored || v_arg;
      end if;
    end loop;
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
  end if;

  -- Organisation
  if coalesce(v_row ->> 'organization_id', v_row ->> 'org_id') ~ '^[0-9a-f-]{36}$' then
    v_org := coalesce(v_row ->> 'organization_id', v_row ->> 'org_id')::uuid;
  elsif v_org_rule = 'org_self' then
    v_org := case when v_row ->> 'id' ~ '^[0-9a-f-]{36}$' then (v_row ->> 'id')::uuid end;
  elsif v_org_rule = 'org_scope' then
    if v_row ->> 'scope' = 'org' and v_row ->> 'scope_id' ~ '^[0-9a-f-]{36}$' then
      v_org := (v_row ->> 'scope_id')::uuid;
    elsif v_row ->> 'scope' = 'branch' then
      v_org := audit.org_of('branches', v_row ->> 'scope_id');
    end if;
  elsif v_org_rule like 'org=%' then
    v_org := audit.org_of(
      split_part(substr(v_org_rule, 5), ':', 2),
      v_row ->> split_part(substr(v_org_rule, 5), ':', 1));
  end if;

  -- Parent record
  if v_parent is not null then
    v_parent_id := v_row ->> split_part(v_parent, ':', 1);
    v_parent := split_part(v_parent, ':', 2);
  end if;

  if tg_op = 'UPDATE' then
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
    client_info, request_id, parent_table, parent_id
  ) values (
    v_org,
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
    left(v_headers ->> 'x-request-id', 100),
    v_parent,
    v_parent_id
  );

  return null;
end;
$$;

revoke all on function audit.record_change() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. Enrolment
-- -----------------------------------------------------------------------------

do $$
declare
  v_tracked_table text;
  v_options text[];
  v_entry text[];
begin
  foreach v_entry slice 1 in array array[
    -- table, options (comma-separated; '' for none)
    -- access
    array['organizations', 'org_self'],
    array['users', ''],
    array['user_role_assignments', 'org_scope'],
    array['role_permissions', 'org=role_id:roles,parent=role_id:roles'],
    array['invitation_role_assignments', 'org=invitation_id:invitations,parent=invitation_id:invitations'],
    array['org_positions', ''],
    array['org_position_assignments', 'parent=position_id:org_positions'],
    -- workshop
    array['repair_order_lines', 'org=repair_order_id:repair_orders,parent=repair_order_id:repair_orders'],
    array['repair_order_source_document_links', 'org=repair_order_id:repair_orders,parent=repair_order_id:repair_orders'],
    array['workshop_source_document_lines', 'org=workshop_source_document_id:workshop_source_documents,parent=workshop_source_document_id:workshop_source_documents'],
    array['wdd_matcher_sessions', ''],
    array['wdd_matcher_session_files', ''],
    -- attachments and comments
    array['app_attachments', ''],
    array['app_comments', ''],
    -- helpdesk
    array['helpdesk_settings', ''],
    array['helpdesk_ticket_types', ''],
    array['helpdesk_ticket_type_acceptors', 'parent=ticket_type_id:helpdesk_ticket_types'],
    array['helpdesk_ticket_type_default_responders', 'parent=ticket_type_id:helpdesk_ticket_types'],
    array['helpdesk_tickets', ''],
    array['helpdesk_ticket_assignees', 'parent=ticket_id:helpdesk_tickets'],
    array['helpdesk_ticket_acceptors', 'parent=ticket_id:helpdesk_tickets'],
    array['helpdesk_ticket_comments', 'parent=ticket_id:helpdesk_tickets'],
    array['helpdesk_ticket_references', 'org=ticket_id:helpdesk_tickets,parent=ticket_id:helpdesk_tickets'],
    -- inventory
    array['inventory_import_jobs', ''],
    array['inventory_reorder_suggestion_actions', ''],
    array['inventory_movement_type_effects', ''],
    -- child lines of documents already tracked: link them to their header
    array['inventory_movement_lines', 'parent=movement_id:inventory_movement_headers'],
    array['internal_order_lines', 'parent=internal_order_id:internal_orders'],
    array['inventory_branch_transfer_lines', 'parent=transfer_id:inventory_branch_transfers'],
    array['inventory_count_lines', 'parent=count_session_id:inventory_count_sessions'],
    array['inventory_reservation_lines', 'parent=reservation_id:inventory_reservations'],
    array['inventory_purchase_order_lines', 'parent=purchase_order_id:inventory_purchase_orders'],
    array['inventory_variants', 'parent=product_id:inventory_products'],
    array['inventory_item_images', 'parent=product_id:inventory_products']
  ]
  loop
    v_tracked_table := v_entry[1];
    continue when to_regclass('public.' || v_tracked_table) is null;

    v_options := case when v_entry[2] = '' then '{}'::text[] else string_to_array(v_entry[2], ',') end;

    -- A parent option naming a column the table does not have is dropped, so
    -- a renamed column never makes the trigger fail.
    select coalesce(array_agg(o), '{}') into v_options
      from unnest(v_options) o
     where o not like 'parent=%' and o not like 'org=%'
        or exists (
          select 1 from information_schema.columns c
           where c.table_schema = 'public'
             and c.table_name = v_tracked_table
             and c.column_name = split_part(substr(o, strpos(o, '=') + 1), ':', 1)
        );

    perform audit.enable_tracking(('public.' || v_tracked_table)::regclass, v_options);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Reading: a record's history includes its child records
-- -----------------------------------------------------------------------------

drop function if exists public.audit_record_history(uuid, text, text, timestamptz, integer);

create function public.audit_record_history(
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
  request_id text,
  parent_table text,
  parent_id text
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
           rc.changed_fields, rc.old_values, rc.new_values, rc.client_info, rc.request_id,
           rc.parent_table, rc.parent_id
      from audit.record_changes rc
     where rc.organization_id = p_organization_id
       and (
         p_record_id is null
         and (p_table_name is null or rc.table_name = p_table_name)
         or p_record_id is not null
         and (
           (rc.record_id = p_record_id and (p_table_name is null or rc.table_name = p_table_name))
           or (rc.parent_id = p_record_id and (p_table_name is null or rc.parent_table = p_table_name))
         )
       )
       and (p_before is null or rc.changed_at < p_before)
     order by rc.changed_at desc
     limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;

revoke all on function public.audit_record_history(uuid, text, text, timestamptz, integer) from public, anon;
grant execute on function public.audit_record_history(uuid, text, text, timestamptz, integer) to authenticated, service_role;
