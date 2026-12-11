-- ============================================================================
-- TEST: historia ruchów magazynowych jest chroniona (2026-12-11)
-- ============================================================================
-- Sprawdza migrację 20270113090000_inventory_history_hardening:
-- * role API nie mają TRUNCATE ani zapisu do dzienników, logu i zdarzeń;
-- * TRUNCATE dziennika jest odrzucany także dla właściciela;
-- * operator nie wstawi wiersza do logu dokumentów z API;
-- * administrator nie zmieni ani nie usunie systemowego typu ruchu;
-- * retencja audit.record_changes to 72 miesiące.
-- Organizacja „Ambra – testy”, użytkownik +admin. Wszystko się wycofuje.
-- Uruchamiane przez Supabase MCP; wynik to wiersze tabeli r.

BEGIN;

SELECT plan(7);

CREATE TEMP TABLE r (seq serial, line text);
GRANT INSERT, SELECT ON r TO authenticated;
GRANT USAGE ON SEQUENCE r_seq_seq TO authenticated;

CREATE TEMP TABLE fx (org uuid, usr uuid, type_id uuid, type_name text);
GRANT SELECT ON fx TO authenticated;
INSERT INTO fx
SELECT '50dc463a-0164-4ccb-b9aa-5e5511975bb9'::uuid,
       '3282eefa-5f29-4f60-9143-97ad3111dfc3'::uuid,
       t.id, t.name
  FROM inventory_movement_types t
 WHERE t.organization_id = '50dc463a-0164-4ccb-b9aa-5e5511975bb9' AND t.is_system AND t.code = '101';

-- 1. Uprawnienia ról API
INSERT INTO r(line) SELECT ok(
  NOT has_table_privilege('authenticated', 'public.inventory_stock_ledger_entries', 'TRUNCATE')
  AND NOT has_table_privilege('anon', 'public.inventory_stock_ledger_entries', 'TRUNCATE')
  AND NOT has_table_privilege('authenticated', 'public.inventory_movement_headers', 'TRUNCATE')
  AND NOT has_table_privilege('authenticated', 'public.inventory_balances', 'TRUNCATE'),
  'anon i authenticated nie mają TRUNCATE na historii');

INSERT INTO r(line) SELECT ok(
  NOT has_table_privilege('authenticated', 'public.inventory_stock_ledger_entries', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.inventory_warehouse_ledger', 'DELETE')
  AND NOT has_table_privilege('authenticated', 'public.inventory_movement_audit_log', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.inventory_reservation_events', 'DELETE')
  AND NOT has_table_privilege('authenticated', 'public.inventory_stock_block_events', 'DELETE')
  AND NOT has_table_privilege('authenticated', 'public.inventory_movement_type_effects', 'UPDATE'),
  'authenticated nie zapisuje do dzienników, logu, zdarzeń i efektów');

INSERT INTO r(line) SELECT ok(
  has_table_privilege('authenticated', 'public.inventory_stock_ledger_entries', 'SELECT')
  AND has_table_privilege('authenticated', 'public.inventory_movement_audit_log', 'SELECT')
  AND has_table_privilege('authenticated', 'public.inventory_movement_headers', 'INSERT'),
  'odczyt historii i zapis szkiców zostają');

-- 2. TRUNCATE odrzucony także dla właściciela
INSERT INTO r(line) SELECT throws_ok(
  'TRUNCATE public.inventory_stock_ledger_entries', '42501', NULL,
  'TRUNCATE dziennika odrzucony triggerem');

-- 3. Log dokumentów: brak polityki INSERT
INSERT INTO r(line) SELECT ok(
  NOT EXISTS (SELECT 1 FROM pg_policies
               WHERE tablename = 'inventory_movement_audit_log' AND cmd = 'INSERT'),
  'brak polityki INSERT na inventory_movement_audit_log');

-- 4. Typ systemowy nie do zmiany z API
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  json_build_object('sub', (SELECT usr FROM fx)::text, 'role', 'authenticated')::text, true);

UPDATE public.inventory_movement_types SET name = 'zmienione'
 WHERE id = (SELECT type_id FROM fx);
DELETE FROM public.inventory_movement_types WHERE id = (SELECT type_id FROM fx);

RESET ROLE;

INSERT INTO r(line) SELECT ok(
  (SELECT name FROM inventory_movement_types WHERE id = (SELECT type_id FROM fx))
    IS NOT DISTINCT FROM (SELECT type_name FROM fx),
  'administrator nie zmienia ani nie usuwa typu 101');

-- 5. Retencja 72 miesiące
INSERT INTO r(line) SELECT ok(
  pg_get_function_arguments('audit.maintain_partitions(integer, integer)'::regprocedure)
    LIKE '%p_retention_months integer DEFAULT 72%',
  'audit.maintain_partitions trzyma 72 miesiące');

SELECT line FROM r ORDER BY seq;
SELECT * FROM finish();

ROLLBACK;

-- Wynik 2026-12-11 (po wgraniu migracji): 7/7 ok, użytkownik testowy ma
-- warehouse.settings.manage, więc test 6 sprawdza realną blokadę.
