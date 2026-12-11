-- ============================================================================
-- TEST: nothing leaves a magazyn that it does not hold (2026-12-09)
-- ============================================================================
-- Jednostka 9151 with magazyny 91511 and 91512 in one branch.
-- * After an MM moves everything from 91511 to 91512, a KPZ of the PZ of
--   91511 is refused (the magazyn holds 0), although the shelf has stock.
-- * A KPZ carries the magazyn of its PZ; a KPZ of a PZ without magazyn may
--   take the stock without magazyn.
-- * Moving a part between shelves of one magazyn is never refused.
-- * A WU whose part has no magazyn may not take stock booked to a magazyn;
--   the same WU from the reservation's magazyn goes through.
-- * The products list sums the chosen magazyny (v3).
-- Executed live against supabase-target via Supabase MCP; everything rolls back.

BEGIN;

-- Fixtures: the tests run in the org "Ambra – testy" (the only test org on
-- supabase-target). The test part and its variant are created here and
-- rolled back with everything else.
INSERT INTO inventory_products (id, organization_id, name, base_unit_id)
VALUES ('00000000-0000-4000-8000-0000000fe364', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', 'RETEST part', '70672c45-7705-4b3f-91af-f892581246e1');
INSERT INTO inventory_variants (id, organization_id, product_id, sku)
VALUES ('fe364ce2-1f72-4df5-ab92-6361ec95e0da', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', '00000000-0000-4000-8000-0000000fe364', 'RETEST-STD');

SELECT plan(9);

CREATE TEMP TABLE fx (
  org uuid, branch uuid, e2e_user uuid, v_std uuid, unit uuid,
  loc uuid, loc2 uuid, loc_prz uuid, j1 uuid, m1 uuid, m1b uuid,
  pz1 uuid, pz2 uuid, ro uuid, rol1 uuid
);
GRANT SELECT, UPDATE ON fx TO authenticated;
INSERT INTO fx SELECT
  '50dc463a-0164-4ccb-b9aa-5e5511975bb9'::uuid,
  gen_random_uuid(),
  '3282eefa-5f29-4f60-9143-97ad3111dfc3'::uuid,
  'fe364ce2-1f72-4df5-ab92-6361ec95e0da'::uuid,
  '70672c45-7705-4b3f-91af-f892581246e1'::uuid,
  gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
  gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
  null, null, gen_random_uuid(), gen_random_uuid();

CREATE TEMP TABLE test_log (seq serial, line text);
GRANT INSERT, SELECT ON test_log TO authenticated;
GRANT USAGE ON SEQUENCE test_log_seq_seq TO authenticated;

INSERT INTO branches (id, organization_id, name, branch_number)
SELECT branch, org, '151-branch', 997 FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory)
SELECT loc, org, branch, '151 regał A', '151-A', true FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory)
SELECT loc2, org, branch, '151 regał B', '151-B', true FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory, purpose)
SELECT loc_prz, org, branch, '151 strefa przyjęć', '151-PRZ', true, 'receiving' FROM fx;

INSERT INTO branch_warehouses (id, organization_id, branch_id, code, name, order_prefix)
SELECT j1, org, branch, '9151', '151 VW', 'ZL' FROM fx;
INSERT INTO unit_warehouses (id, organization_id, branch_id, unit_id, code, name)
SELECT m1, org, branch, j1, '91511', '151 blacharnia' FROM fx;
INSERT INTO unit_warehouses (id, organization_id, branch_id, unit_id, code, name)
SELECT m1b, org, branch, j1, '91512', '151 lakiery' FROM fx;

INSERT INTO repair_orders (id, organization_id, branch_id, order_number, zl_number, status)
SELECT ro, org, branch, '151-RO', '151ZL', 'open' FROM fx;
INSERT INTO repair_order_lines (id, repair_order_id, product_code, product_name, ordered_quantity, unit)
SELECT rol1, ro, 'P151A', '151 part A', 1, 'szt' FROM fx;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);

-- PZ1: 3 pieces into 91511 on shelf A
UPDATE fx SET pz1 = (inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '101',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 3, 'destination_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT m1 FROM fx))),
  NULL, NULL, NULL, '151-PZ1', NULL, NULL, (SELECT e2e_user FROM fx)) ->> 'movement_id')::uuid;

-- MM: all 3 from 91511 (shelf A) to 91512 (shelf B)
SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '801',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 3, 'source_location_id', (SELECT loc FROM fx), 'destination_location_id', (SELECT loc2 FROM fx),
    'warehouse_id', (SELECT m1 FROM fx), 'destination_warehouse_id', (SELECT m1b FROM fx))),
  NULL, NULL, NULL, '151-MM', NULL, NULL, (SELECT e2e_user FROM fx));

INSERT INTO test_log(line) SELECT ok(
  (SELECT quantity FROM inventory_warehouse_stock WHERE warehouse_id = (SELECT m1 FROM fx) AND variant_id = (SELECT v_std FROM fx)) = 0
  AND (SELECT quantity FROM inventory_warehouse_stock WHERE warehouse_id = (SELECT m1b FROM fx) AND variant_id = (SELECT v_std FROM fx)) = 3,
  'T1: the MM moves all 3 from 91511 to 91512');

-- PZ2: 1 piece without magazyn on shelf A (the shelf has stock again)
UPDATE fx SET pz2 = (inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '101',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 1, 'destination_location_id', (SELECT loc FROM fx))),
  NULL, NULL, NULL, '151-PZ2', NULL, NULL, (SELECT e2e_user FROM fx)) ->> 'movement_id')::uuid;

-- A KPZ of PZ1 takes from 91511, which holds nothing
DO $$
BEGIN
  PERFORM inventory_post_receipt_correction((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
    (SELECT pz1 FROM fx),
    jsonb_build_array(jsonb_build_object('original_line_id',
      (SELECT id FROM inventory_movement_lines WHERE movement_id = (SELECT pz1 FROM fx)), 'quantity', 1)),
    '151 korekta');
  INSERT INTO test_log(line) SELECT ok(false, 'T2: a KPZ from a magazyn that holds nothing is refused');
EXCEPTION WHEN sqlstate '22023' THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ '^The magazyn holds only 0(\.0+)? of',
    'T2: a KPZ from a magazyn that holds nothing is refused');
END $$;

-- A KPZ of PZ2 (without magazyn) takes the stock without magazyn
SELECT inventory_post_receipt_correction((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
  (SELECT pz2 FROM fx),
  jsonb_build_array(jsonb_build_object('original_line_id',
    (SELECT id FROM inventory_movement_lines WHERE movement_id = (SELECT pz2 FROM fx)), 'quantity', 1)),
  '151 korekta bez magazynu');

INSERT INTO test_log(line) SELECT is(
  (SELECT on_hand_quantity FROM inventory_balances WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_std FROM fx)),
  0::numeric, 'T3: a KPZ of a PZ without magazyn takes the stock without magazyn');

-- Moving 1 piece of 91512 between shelves (B -> A) is not an issue
SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '801',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 1, 'source_location_id', (SELECT loc2 FROM fx), 'destination_location_id', (SELECT loc FROM fx),
    'warehouse_id', (SELECT m1b FROM fx))),
  NULL, NULL, NULL, '151-MM-regal', NULL, NULL, (SELECT e2e_user FROM fx));

INSERT INTO test_log(line) SELECT is(
  (SELECT quantity FROM inventory_warehouse_stock WHERE warehouse_id = (SELECT m1b FROM fx) AND variant_id = (SELECT v_std FROM fx)),
  3::numeric, 'T4: moving a part between shelves of one magazyn keeps its stock');

-- A part for the order: 1 piece into 91511 with a reservation, put away on shelf A
SELECT inventory_create_and_finalize_receipt(
  (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 1, 'destination_location_id', (SELECT loc_prz FROM fx), 'warehouse_id', (SELECT m1 FROM fx))),
  NULL, NULL, NULL, '151-PZ3', NULL, NULL, (SELECT e2e_user FROM fx),
  jsonb_build_array(jsonb_build_object('line_index', 1, 'zl_number', '151ZL', 'product_code', 'P151A')));
SELECT inventory_putaway_from_receiving((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
  (SELECT v_std FROM fx), 1, (SELECT loc FROM fx), (SELECT rol1 FROM fx), NULL);

-- An old reservation without magazyn: the WU may not take stock of a magazyn
RESET ROLE;
UPDATE inventory_reservation_lines SET warehouse_id = NULL
WHERE repair_order_line_id = (SELECT rol1 FROM fx);
SET LOCAL ROLE authenticated;

DO $$
BEGIN
  PERFORM repair_order_issue_parts((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
    (SELECT ro FROM fx),
    jsonb_build_array(jsonb_build_object('repair_order_line_id', (SELECT rol1 FROM fx), 'quantity', 1,
      'allocation_line_id', (SELECT al.id FROM inventory_allocation_lines al
        JOIN inventory_reservation_lines rl ON rl.id = al.reservation_line_id
        WHERE rl.repair_order_line_id = (SELECT rol1 FROM fx) LIMIT 1))),
    'Mechanik 151', NULL);
  INSERT INTO test_log(line) SELECT ok(false, 'T5: a WU without magazyn may not take stock of a magazyn');
EXCEPTION WHEN sqlstate '22023' THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM LIKE 'Stock without magazyn holds only %',
    'T5: a WU without magazyn may not take stock of a magazyn');
END $$;

-- With the reservation's magazyn (91511) the same WU goes through
RESET ROLE;
UPDATE inventory_reservation_lines SET warehouse_id = (SELECT m1 FROM fx)
WHERE repair_order_line_id = (SELECT rol1 FROM fx);
SET LOCAL ROLE authenticated;

SELECT repair_order_issue_parts((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
  (SELECT ro FROM fx),
  jsonb_build_array(jsonb_build_object('repair_order_line_id', (SELECT rol1 FROM fx), 'quantity', 1,
    'allocation_line_id', (SELECT al.id FROM inventory_allocation_lines al
      JOIN inventory_reservation_lines rl ON rl.id = al.reservation_line_id
      WHERE rl.repair_order_line_id = (SELECT rol1 FROM fx) LIMIT 1))),
  'Mechanik 151', NULL);

INSERT INTO test_log(line) SELECT is(
  (SELECT quantity FROM inventory_warehouse_stock WHERE warehouse_id = (SELECT m1 FROM fx) AND variant_id = (SELECT v_std FROM fx)),
  0::numeric, 'T6: the WU from 91511 takes its piece');

INSERT INTO test_log(line) SELECT ok(
  (SELECT document_number FROM inventory_movement_headers
   WHERE reference_type = 'repair_order' AND reference_id = (SELECT ro FROM fx)::text
     AND movement_type_code = '261') LIKE 'WU(91511)/%/9151',
  'T7: the WU is numbered in the series of 91511');

-- Products list: 91512 holds 3 of the part, 91511 nothing
INSERT INTO test_log(line) SELECT ok(
  EXISTS (
    SELECT 1 FROM inventory_product_page_by_stock_v3(
      (SELECT org FROM fx), (SELECT branch FROM fx), 'on_hand_quantity', false, NULL, NULL, NULL, NULL,
      ARRAY[(SELECT product_id FROM inventory_variants WHERE id = (SELECT v_std FROM fx))], NULL,
      '{"on_hand": {"min": 3, "max": 3}}'::jsonb, NULL, NULL, 50, 0, ARRAY[(SELECT m1b FROM fx)])),
  'T8: the list sums the stock of magazyn 91512 (3)');

INSERT INTO test_log(line) SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM inventory_product_page_by_stock_v3(
      (SELECT org FROM fx), (SELECT branch FROM fx), 'on_hand_quantity', false, NULL, NULL, NULL, NULL,
      ARRAY[(SELECT product_id FROM inventory_variants WHERE id = (SELECT v_std FROM fx))], NULL,
      NULL, NULL, NULL, 50, 0, ARRAY[(SELECT m1 FROM fx)])),
  'T9: a product with nothing in magazyn 91511 is not listed for it');

RESET ROLE;

DO $$
BEGIN
  RAISE EXCEPTION 'PGTAP 151 (rolled back): not ok = %, total = %. Failing: %',
    (SELECT count(*) FILTER (WHERE line NOT LIKE 'ok %') FROM test_log),
    (SELECT count(*) FROM test_log),
    COALESCE((SELECT string_agg(split_part(line, E'\n', 1), ' | ' ORDER BY seq)
              FROM test_log WHERE line NOT LIKE 'ok %'), 'none');
END $$;

ROLLBACK;
