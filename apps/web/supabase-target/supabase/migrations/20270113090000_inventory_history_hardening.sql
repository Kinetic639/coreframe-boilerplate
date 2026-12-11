-- ============================================================================
-- Historia ruchów magazynowych: zabezpieczenia (etap 1 analizy ruchów, 2026-12-11)
-- ============================================================================
-- Dziennik ilości, dziennik per magazyn, log dokumentów i zdarzenia rezerwacji
-- i blokad są dopisywane tylko przez funkcje silnika (SECURITY DEFINER).
-- Aplikacja je wyłącznie czyta. Ta migracja domyka to po stronie uprawnień:
--
-- 1. TRUNCATE: role anon i authenticated tracą TRUNCATE na wszystkich
--    tabelach inventory_* i warehouse_*. Triggery wierszowe nie chronią przed
--    TRUNCATE, więc dzienniki, log, dokumenty, bilanse i zdarzenia dostają
--    dodatkowo trigger BEFORE TRUNCATE (dotyczy każdej roli, także właściciela).
-- 2. Zapis z API: anon i authenticated tracą INSERT, UPDATE i DELETE na
--    dziennikach, logu dokumentów, zdarzeniach rezerwacji i blokad oraz na
--    efektach typów ruchów. Polityka, która pozwalała operatorowi wstawić
--    dowolny wiersz do inventory_movement_audit_log, znika.
-- 3. Typy systemowe: polityka RESTRICTIVE nie pozwala z API zmienić ani usunąć
--    typu ruchu z is_system = true. Funkcje dosiewające typy działają jako
--    właściciel i jej nie podlegają.
-- 4. Retencja audit.record_changes: 72 miesiące zamiast 24 (dokumenty
--    magazynowe trzeba przechowywać 5 lat od początku roku następującego po
--    roku obrotowym, art. 74 ustawy o rachunkowości).
--
-- Nie zmienia się: zapisy przez funkcje silnika, odczyty aplikacji, funkcje
-- admin_reset_demo_org_data i admin_purge_org_business_data (kasują wierszami
-- jako właściciel, nie przez TRUNCATE).
--
-- Test: apps/web/supabase/tests/154_inventory_history_hardening_test.sql
-- ============================================================================

-- 1a. TRUNCATE odebrany rolom API na tabelach magazynu -------------------------
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.relname
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind IN ('r', 'p')
       AND (c.relname LIKE 'inventory\_%' OR c.relname LIKE 'warehouse\_%')
  LOOP
    EXECUTE format('REVOKE TRUNCATE ON public.%I FROM anon, authenticated', t.relname);
  END LOOP;
END
$$;

-- 1b. Trigger BEFORE TRUNCATE na historii --------------------------------------
CREATE OR REPLACE FUNCTION public.inventory_history_no_truncate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  RAISE EXCEPTION 'Historii magazynu nie można wyczyścić (TRUNCATE na %)', TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'inventory_stock_ledger_entries',
    'inventory_warehouse_ledger',
    'inventory_movement_audit_log',
    'inventory_movement_headers',
    'inventory_movement_lines',
    'inventory_movement_correction_lines',
    'inventory_balances',
    'inventory_warehouse_stock',
    'inventory_reservation_events',
    'inventory_stock_block_events'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS inventory_history_no_truncate ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER inventory_history_no_truncate BEFORE TRUNCATE ON public.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION public.inventory_history_no_truncate()', t);
  END LOOP;
END
$$;

-- 2. Historia tylko do odczytu z API -------------------------------------------
REVOKE INSERT, UPDATE, DELETE ON
  public.inventory_stock_ledger_entries,
  public.inventory_warehouse_ledger,
  public.inventory_movement_audit_log,
  public.inventory_reservation_events,
  public.inventory_stock_block_events,
  public.inventory_movement_type_effects
FROM anon, authenticated;

DROP POLICY IF EXISTS inventory_audit_log_insert ON public.inventory_movement_audit_log;

-- 3. Typy systemowe nie do zmiany z API ----------------------------------------
DROP POLICY IF EXISTS inventory_movement_types_system_update_deny ON public.inventory_movement_types;
CREATE POLICY inventory_movement_types_system_update_deny
  ON public.inventory_movement_types
  AS RESTRICTIVE
  FOR UPDATE
  TO anon, authenticated
  USING (NOT is_system)
  WITH CHECK (NOT is_system);

DROP POLICY IF EXISTS inventory_movement_types_system_delete_deny ON public.inventory_movement_types;
CREATE POLICY inventory_movement_types_system_delete_deny
  ON public.inventory_movement_types
  AS RESTRICTIVE
  FOR DELETE
  TO anon, authenticated
  USING (NOT is_system);

-- 4. Retencja logu zmian: 72 miesiące --------------------------------------------
create or replace function audit.maintain_partitions(
  p_months_ahead integer default 3,
  p_retention_months integer default 72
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

comment on table audit.record_changes is
  'Automatic change trail (trigger-written, append-only, monthly partitions, 72 months). Read via public.audit_record_history().';
