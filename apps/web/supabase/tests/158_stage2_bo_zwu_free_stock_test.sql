-- ============================================================================
-- TEST: BO (561), ZWD / LIK z wolnego stanu (122 / 551), ZWU (262)
-- ============================================================================
-- BO puts 4 parts into magazyn 91581 (BO(91581)/<nr>/<rr>/9158). A manual
-- ZWD of 1 and a LIK of 1 take free stock; a LIK of blocked parts is
-- refused. A repair order gets 3 parts by WU; a ZWU of 1 puts one back on
-- the shelf as free stock, the order line's issued quantity drops to 2
-- (issue 3, return 1), a ZWU of more than is left is refused and the WU
-- cannot be reversed any more.
-- Executed live against supabase-target via Supabase MCP; everything rolls back.

BEGIN;

-- Fixtures: the tests run in the org "Ambra – testy" (the only test org on
-- supabase-target). The test part and its variant are created here and
-- rolled back with everything else.
INSERT INTO inventory_products (id, organization_id, name, base_unit_id)
VALUES ('00000000-0000-4000-8000-0000000fe364', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', 'RETEST part', '70672c45-7705-4b3f-91af-f892581246e1');
INSERT INTO inventory_variants (id, organization_id, product_id, sku)
VALUES ('fe364ce2-1f72-4df5-ab92-6361ec95e0da', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', '00000000-0000-4000-8000-0000000fe364', 'RETEST-STD');

SELECT plan(12);

CREATE TEMP TABLE fx (
  org uuid, branch uuid, e2e_user uuid, v_std uuid, unit uuid,
  loc uuid, loc_prz uuid, j1 uuid, m1 uuid, ro uuid, rol1 uuid,
  bo_number text, wu uuid, wu_line uuid, zwu uuid, zwu_number text
);
GRANT SELECT, UPDATE ON fx TO authenticated;
INSERT INTO fx SELECT
  '50dc463a-0164-4ccb-b9aa-5e5511975bb9'::uuid,
  gen_random_uuid(),
  '3282eefa-5f29-4f60-9143-97ad3111dfc3'::uuid,
  'fe364ce2-1f72-4df5-ab92-6361ec95e0da'::uuid,
  '70672c45-7705-4b3f-91af-f892581246e1'::uuid,
  gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
  gen_random_uuid(), gen_random_uuid(), null, null, null, null, null;

CREATE TEMP TABLE test_log (seq serial, line text);
GRANT INSERT, SELECT ON test_log TO authenticated;
GRANT USAGE ON SEQUENCE test_log_seq_seq TO authenticated;

-- 1. Catalog ------------------------------------------------------------------

INSERT INTO test_log(line) SELECT ok(
  (SELECT count(*) = 5 FROM inventory_movement_types mt
   JOIN inventory_document_types dt ON dt.id = mt.document_type_id
   WHERE mt.organization_id = (SELECT org FROM fx) AND mt.deleted_at IS NULL AND mt.allows_manual_entry
     AND ((mt.code = '561' AND dt.code = 'BO') OR (mt.code = '262' AND dt.code = 'ZWU')
       OR (mt.code = '122' AND dt.code = 'ZWD') OR (mt.code = '551' AND dt.code = 'LIK')
       OR (mt.code = '291' AND dt.code = 'RW'))),
  'T1: BO / 561, ZWU / 262 exist; ZWD / 122 and LIK / 551 are manual now');

INSERT INTO test_log(line) SELECT ok(
  (SELECT count(*) = 4 FROM inventory_movement_type_field_policies p
   WHERE p.organization_id = (SELECT org FROM fx) AND p.deleted_at IS NULL
     AND ((p.movement_type_code IN ('122', '551') AND p.field_key = 'header.note' AND p.policy = 'required')
       OR (p.movement_type_code = '122' AND p.field_key = 'header.recipient_name' AND p.policy = 'required')
       OR (p.movement_type_code = '561' AND p.field_key = 'line.destination_location_id' AND p.policy = 'required'))),
  'T2: policies: ZWD / LIK need a reason, ZWD a recipient, BO a destination');

-- 2. Fixtures -------------------------------------------------------------------

INSERT INTO branches (id, organization_id, name, branch_number)
SELECT branch, org, '158-branch', 993 FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory)
SELECT loc, org, branch, '158 regał', '158-A', true FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory, purpose)
SELECT loc_prz, org, branch, '158 strefa przyjęć', '158-PRZ', true, 'receiving' FROM fx;
INSERT INTO branch_warehouses (id, organization_id, branch_id, code, name, order_prefix)
SELECT j1, org, branch, '9158', '158 jednostka', 'ZL' FROM fx;
INSERT INTO unit_warehouses (id, organization_id, branch_id, unit_id, code, name)
SELECT m1, org, branch, j1, '91581', '158 magazyn' FROM fx;
INSERT INTO repair_orders (id, organization_id, branch_id, order_number, zl_number, status)
SELECT ro, org, branch, '158-RO', '158ZL', 'open' FROM fx;
INSERT INTO repair_order_lines (id, repair_order_id, product_code, product_name, ordered_quantity, unit)
SELECT rol1, ro, 'P158A', '158 part A', 3, 'szt' FROM fx;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);

-- 3. BO of 4 --------------------------------------------------------------------

UPDATE fx SET bo_number = (inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '561',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 4, 'destination_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT m1 FROM fx))),
  NULL, NULL, NULL, NULL, '158 stan przed Ambrą', NULL, (SELECT e2e_user FROM fx)) ->> 'document_number');

INSERT INTO test_log(line) SELECT ok(
  (SELECT on_hand_quantity = 4 FROM inventory_balances
   WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_std FROM fx))
  AND (SELECT bo_number FROM fx) ~ '^BO\(91581\)/1/[0-9]{2}/9158$',
  'T3: the BO puts 4 on the shelf, numbered ' || COALESCE((SELECT bo_number FROM fx), 'null'));

-- 4. ZWD and LIK from free stock -------------------------------------------------

SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '122',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 1, 'source_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT m1 FROM fx))),
  NULL, NULL, 'Dostawca 158', NULL, '158 zła część', NULL, (SELECT e2e_user FROM fx));
SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '551',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 1, 'source_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT m1 FROM fx))),
  NULL, NULL, NULL, NULL, '158 pęknięta przy montażu', NULL, (SELECT e2e_user FROM fx));

INSERT INTO test_log(line) SELECT ok(
  (SELECT on_hand_quantity = 2 FROM inventory_balances
   WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_std FROM fx))
  AND (SELECT quantity = 2 FROM inventory_warehouse_stock
       WHERE warehouse_id = (SELECT m1 FROM fx) AND variant_id = (SELECT v_std FROM fx)),
  'T4: a manual ZWD of 1 and LIK of 1 take free stock: 4 - 2 = 2');

-- Block 1 of the 2 left: a LIK of 2 from free stock is refused.
SELECT inventory_block_stock((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'location_id', (SELECT loc FROM fx), 'quantity', 1)),
  'damaged', '158 do sprawdzenia', NULL, NULL, NULL);

DO $$
BEGIN
  PERFORM inventory_create_and_finalize(
    (SELECT org FROM fx), (SELECT branch FROM fx), '551',
    jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
      'quantity', 2, 'source_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT m1 FROM fx))),
    NULL, NULL, NULL, NULL, '158 za dużo', NULL, (SELECT e2e_user FROM fx));
  INSERT INTO test_log(line) SELECT fail('T5: expected a LIK of blocked parts from free stock to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT is(SQLSTATE, 'P0003', 'T5: a manual LIK cannot take blocked parts: 2 > D 1');
END $$;

-- 5. WU of 3 to the repair order -----------------------------------------------------

SELECT inventory_create_and_finalize_receipt(
  (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 3, 'destination_location_id', (SELECT loc_prz FROM fx), 'warehouse_id', (SELECT m1 FROM fx))),
  NULL, NULL, NULL, '158-PZ', NULL, NULL, (SELECT e2e_user FROM fx),
  jsonb_build_array(jsonb_build_object('line_index', 1, 'zl_number', '158ZL', 'product_code', 'P158A')));
SELECT inventory_putaway_from_receiving((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
  (SELECT v_std FROM fx), 3, (SELECT loc FROM fx), (SELECT rol1 FROM fx), NULL);

UPDATE fx SET wu = (repair_order_issue_parts((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
  (SELECT ro FROM fx),
  jsonb_build_array(jsonb_build_object('repair_order_line_id', (SELECT rol1 FROM fx), 'quantity', 3,
    'allocation_line_id', (SELECT al.id FROM inventory_allocation_lines al
      JOIN inventory_reservation_lines rl ON rl.id = al.reservation_line_id
      WHERE rl.repair_order_line_id = (SELECT rol1 FROM fx) LIMIT 1))),
  'Mechanik 158', NULL) ->> 'movement_id')::uuid;
UPDATE fx SET wu_line = (SELECT id FROM inventory_movement_lines WHERE movement_id = (SELECT wu FROM fx) LIMIT 1);

INSERT INTO test_log(line) SELECT ok(
  (SELECT on_hand_quantity = 2 FROM inventory_balances
   WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_std FROM fx)),
  'T6: the WU takes the 3 parts of the order (shelf back to 2)');

-- 6. ZWU of 1 ---------------------------------------------------------------------

UPDATE fx SET zwu = r.movement_id, zwu_number = r.document_number
FROM (
  SELECT (j->>'movement_id')::uuid AS movement_id, j->>'document_number' AS document_number
  FROM (SELECT inventory_post_repair_order_return(
    (SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx), (SELECT wu FROM fx),
    jsonb_build_array(jsonb_build_object('original_line_id', (SELECT wu_line FROM fx), 'quantity', 1)),
    '158 część niepotrzebna') AS j) s
) r;

INSERT INTO test_log(line) SELECT ok(
  (SELECT on_hand_quantity = 3 AND reserved_quantity = 0 AND allocated_quantity = 0 FROM inventory_balances
   WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_std FROM fx))
  AND (SELECT quantity = 3 FROM inventory_warehouse_stock
       WHERE warehouse_id = (SELECT m1 FROM fx) AND variant_id = (SELECT v_std FROM fx)),
  'T7: the ZWU puts 1 back on the shelf and into the magazyn as free stock');

INSERT INTO test_log(line) SELECT ok(
  (SELECT zwu_number FROM fx) ~ '^ZWU\(91581\)/1/[0-9]{2}/9158$'
  AND (SELECT reference_type = 'movement_correction' AND reference_id = (SELECT wu FROM fx)::text
       FROM inventory_movement_headers WHERE id = (SELECT zwu FROM fx)),
  'T8: the ZWU is numbered per magazyn and linked to the WU: ' || COALESCE((SELECT zwu_number FROM fx), 'null'));

INSERT INTO test_log(line) SELECT ok(
  (SELECT COALESCE(SUM(applied_quantity) FILTER (WHERE relation_type = 'issue'), 0)
        - COALESCE(SUM(applied_quantity) FILTER (WHERE relation_type = 'return'), 0) = 2
   FROM repair_order_line_movement_links WHERE repair_order_line_id = (SELECT rol1 FROM fx)),
  'T9: the order line keeps 2 issued (issue 3, return 1)');

DO $$
BEGIN
  PERFORM inventory_post_repair_order_return(
    (SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx), (SELECT wu FROM fx),
    jsonb_build_array(jsonb_build_object('original_line_id', (SELECT wu_line FROM fx), 'quantity', 3)),
    '158 za dużo');
  INSERT INTO test_log(line) SELECT fail('T10: expected returning more than is left to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM LIKE 'Only 2% left to correct on this line', 'T10: only 2 left to return: ' || SQLERRM);
END $$;

DO $$
BEGIN
  PERFORM inventory_reverse_movement((SELECT wu FROM fx), (SELECT e2e_user FROM fx), '158 storno po zwrocie');
  INSERT INTO test_log(line) SELECT fail('T11: expected a storno of the WU with a return to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLSTATE = '55000' AND SQLERRM LIKE '%posted corrections%',
    'T11: a WU with a return is not reversed: ' || SQLERRM);
END $$;

DO $$
BEGIN
  PERFORM inventory_post_repair_order_return(
    (SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx), (SELECT zwu FROM fx),
    jsonb_build_array(jsonb_build_object('original_line_id', (SELECT wu_line FROM fx), 'quantity', 1)),
    '158 to nie WU');
  INSERT INTO test_log(line) SELECT fail('T12: expected a ZWU against a non-WU to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT is(SQLSTATE, '55000', 'T12: a ZWU only returns against a posted WU');
END $$;

RESET ROLE;

DO $$
BEGIN
  RAISE EXCEPTION 'PGTAP 158 (rolled back): not ok = %, total = %. Failing: %',
    (SELECT count(*) FILTER (WHERE line NOT LIKE 'ok %') FROM test_log),
    (SELECT count(*) FROM test_log),
    COALESCE((SELECT string_agg(split_part(line, E'\n', 1), ' | ' ORDER BY seq)
              FROM test_log WHERE line NOT LIKE 'ok %'), 'none');
END $$;

ROLLBACK;
