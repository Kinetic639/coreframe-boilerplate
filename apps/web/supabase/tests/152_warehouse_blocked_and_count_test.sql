-- ============================================================================
-- TEST: blocked stock and count differences leave one magazyn (2026-12-10)
-- ============================================================================
-- Jednostka 9152 with magazyny 91521 (2 pieces) and 91522 (1 piece), all on
-- one shelf.
-- * Scrapping 2 blocked pieces from 91522 is refused (it holds 1); from 91521
--   it goes through and 91521 drops to 0.
-- * Scrapping without a magazyn may take only stock without magazyn (none).
-- * A count books its surplus to the magazyn chosen for the session and takes
--   its shortage from it; a shortage without a magazyn is refused.
-- Executed live against supabase-target via Supabase MCP; everything rolls back.

BEGIN;

-- Fixtures: the tests run in the org "Ambra – testy" (the only test org on
-- supabase-target). The test part and its variant are created here and
-- rolled back with everything else.
INSERT INTO inventory_products (id, organization_id, name, base_unit_id)
VALUES ('00000000-0000-4000-8000-0000000fe364', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', 'RETEST part', '70672c45-7705-4b3f-91af-f892581246e1');
INSERT INTO inventory_variants (id, organization_id, product_id, sku)
VALUES ('fe364ce2-1f72-4df5-ab92-6361ec95e0da', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', '00000000-0000-4000-8000-0000000fe364', 'RETEST-STD');

SELECT plan(6);

CREATE TEMP TABLE fx (
  org uuid, branch uuid, e2e_user uuid, v_std uuid, unit uuid,
  loc uuid, j1 uuid, m1 uuid, m2 uuid, blk_line uuid, cs1 uuid, cs2 uuid, cs3 uuid
);
GRANT SELECT, UPDATE ON fx TO authenticated;
INSERT INTO fx SELECT
  '50dc463a-0164-4ccb-b9aa-5e5511975bb9'::uuid,
  gen_random_uuid(),
  '3282eefa-5f29-4f60-9143-97ad3111dfc3'::uuid,
  'fe364ce2-1f72-4df5-ab92-6361ec95e0da'::uuid,
  '70672c45-7705-4b3f-91af-f892581246e1'::uuid,
  gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
  null, gen_random_uuid(), gen_random_uuid(), gen_random_uuid();

CREATE TEMP TABLE test_log (seq serial, line text);
GRANT INSERT, SELECT ON test_log TO authenticated;
GRANT USAGE ON SEQUENCE test_log_seq_seq TO authenticated;

CREATE FUNCTION pg_temp.wh(p_wh uuid) RETURNS numeric LANGUAGE sql AS $$
  SELECT COALESCE((SELECT quantity FROM inventory_warehouse_stock
                   WHERE warehouse_id = p_wh AND variant_id = (SELECT v_std FROM fx)), 0);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.wh(uuid) TO authenticated;

INSERT INTO branches (id, organization_id, name, branch_number)
SELECT branch, org, '152-branch', 996 FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory)
SELECT loc, org, branch, '152 regał A', '152-A', true FROM fx;
INSERT INTO branch_warehouses (id, organization_id, branch_id, code, name, order_prefix)
SELECT j1, org, branch, '9152', '152 VW', 'ZL' FROM fx;
INSERT INTO unit_warehouses (id, organization_id, branch_id, unit_id, code, name)
SELECT m1, org, branch, j1, '91521', '152 blacharnia' FROM fx;
INSERT INTO unit_warehouses (id, organization_id, branch_id, unit_id, code, name)
SELECT m2, org, branch, j1, '91522', '152 lakiery' FROM fx;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);

SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '101',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 2, 'destination_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT m1 FROM fx))),
  NULL, NULL, NULL, '152-PZ1', NULL, NULL, (SELECT e2e_user FROM fx));
SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '101',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 1, 'destination_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT m2 FROM fx))),
  NULL, NULL, NULL, '152-PZ2', NULL, NULL, (SELECT e2e_user FROM fx));

UPDATE fx SET blk_line = (inventory_block_stock((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'location_id', (SELECT loc FROM fx), 'quantity', 2)),
  'damaged', '152 pęknięte', NULL, NULL, NULL) -> 'lines' -> 0 ->> 'block_line_id')::uuid;

DO $$
BEGIN
  PERFORM inventory_issue_blocked_stock((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
    'scrap', jsonb_build_array(jsonb_build_object('block_line_id', (SELECT blk_line FROM fx), 'quantity', 2)),
    '152 likwidacja', NULL, (SELECT m2 FROM fx));
  INSERT INTO test_log(line) SELECT fail('T1: expected scrapping 2 from a magazyn holding 1 to be refused');
EXCEPTION WHEN sqlstate '22023' THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ '^The magazyn holds only 1(\.0+)? of',
    'T1: scrapping 2 from a magazyn holding 1 is refused: ' || SQLERRM);
END $$;

SELECT inventory_issue_blocked_stock((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
  'scrap', jsonb_build_array(jsonb_build_object('block_line_id', (SELECT blk_line FROM fx), 'quantity', 1)),
  '152 likwidacja', NULL, (SELECT m1 FROM fx));

INSERT INTO test_log(line) SELECT ok(
  pg_temp.wh((SELECT m1 FROM fx)) = 1 AND pg_temp.wh((SELECT m2 FROM fx)) = 1,
  'T2: scrapping 1 from 91521 takes it from 91521 only');

DO $$
BEGIN
  PERFORM inventory_issue_blocked_stock((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
    'scrap', jsonb_build_array(jsonb_build_object('block_line_id', (SELECT blk_line FROM fx), 'quantity', 1)),
    '152 likwidacja bez magazynu', NULL, NULL);
  INSERT INTO test_log(line) SELECT fail('T3: expected scrapping without a magazyn to be refused');
EXCEPTION WHEN sqlstate '22023' THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ '^Stock without magazyn holds only 0(\.0+)? of',
    'T3: scrapping without a magazyn may not take stock of a magazyn: ' || SQLERRM);
END $$;

-- Scrap the last blocked piece properly, so the counts below see free stock only
SELECT inventory_issue_blocked_stock((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
  'scrap', jsonb_build_array(jsonb_build_object('block_line_id', (SELECT blk_line FROM fx), 'quantity', 1)),
  '152 likwidacja', NULL, (SELECT m1 FROM fx));
-- Now: shelf 1 piece, 91521 0, 91522 1.

-- Count 1: 3 found where 1 was expected -> surplus 2 into 91521
RESET ROLE;
INSERT INTO inventory_count_sessions (id, organization_id, branch_id, count_number, status, scope)
SELECT cs1, org, branch, '152-INW1', 'submitted', jsonb_build_object('warehouse_id', m1) FROM fx;
INSERT INTO inventory_count_lines (organization_id, branch_id, count_session_id, variant_id, location_id, unit_id,
  expected_quantity, counted_quantity, status, reason_code)
SELECT org, branch, cs1, v_std, loc, unit, 1, 3, 'approved', 'damage' FROM fx;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);
SELECT inventory_approve_count_session((SELECT cs1 FROM fx), (SELECT e2e_user FROM fx));

INSERT INTO test_log(line) SELECT ok(
  pg_temp.wh((SELECT m1 FROM fx)) = 2 AND pg_temp.wh((SELECT m2 FROM fx)) = 1,
  'T4: the surplus of a count goes to the magazyn of the session');

-- Count 2: 2 found where 3 were expected -> shortage 1 from 91521
RESET ROLE;
INSERT INTO inventory_count_sessions (id, organization_id, branch_id, count_number, status, scope)
SELECT cs2, org, branch, '152-INW2', 'submitted', jsonb_build_object('warehouse_id', m1) FROM fx;
INSERT INTO inventory_count_lines (organization_id, branch_id, count_session_id, variant_id, location_id, unit_id,
  expected_quantity, counted_quantity, status, reason_code)
SELECT org, branch, cs2, v_std, loc, unit, 3, 2, 'approved', 'damage' FROM fx;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);
SELECT inventory_approve_count_session((SELECT cs2 FROM fx), (SELECT e2e_user FROM fx));

INSERT INTO test_log(line) SELECT ok(
  pg_temp.wh((SELECT m1 FROM fx)) = 1 AND pg_temp.wh((SELECT m2 FROM fx)) = 1,
  'T5: the shortage of a count leaves the magazyn of the session');

-- Count 3: shortage 1 without a magazyn -> refused (no stock without magazyn)
RESET ROLE;
INSERT INTO inventory_count_sessions (id, organization_id, branch_id, count_number, status, scope)
SELECT cs3, org, branch, '152-INW3', 'submitted', '{}'::jsonb FROM fx;
INSERT INTO inventory_count_lines (organization_id, branch_id, count_session_id, variant_id, location_id, unit_id,
  expected_quantity, counted_quantity, status, reason_code)
SELECT org, branch, cs3, v_std, loc, unit, 2, 1, 'approved', 'damage' FROM fx;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);

DO $$
BEGIN
  PERFORM inventory_approve_count_session((SELECT cs3 FROM fx), (SELECT e2e_user FROM fx));
  INSERT INTO test_log(line) SELECT fail('T6: expected a shortage without magazyn to be refused');
EXCEPTION WHEN sqlstate '22023' THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ '^Stock without magazyn holds only 0(\.0+)? of',
    'T6: a count shortage without a magazyn may not take stock of a magazyn: ' || SQLERRM);
END $$;

RESET ROLE;

DO $$
BEGIN
  RAISE EXCEPTION 'PGTAP 152 (rolled back): not ok = %, total = %. Failing: %',
    (SELECT count(*) FILTER (WHERE line NOT LIKE 'ok %') FROM test_log),
    (SELECT count(*) FROM test_log),
    COALESCE((SELECT string_agg(split_part(line, E'\n', 1), ' | ' ORDER BY seq)
              FROM test_log WHERE line NOT LIKE 'ok %'), 'none');
END $$;

ROLLBACK;
