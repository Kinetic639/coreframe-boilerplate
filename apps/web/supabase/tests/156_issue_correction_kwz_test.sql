-- ============================================================================
-- TEST: KWZ, korekta WZ / zwrot od klienta (movement 202)
-- ============================================================================
-- A PZ puts 5 parts into magazyn 91561, a WZ issues 3 to a customer. The
-- customer returns 1: the KWZ puts it back on the shelf and into the
-- magazyn, is numbered KWZ(91561)/1/<rr>/9156 and is linked to the WZ line.
-- Returning more than is left (2) is refused, as is a KWZ against a PZ and
-- a storno of the corrected WZ. A second KWZ returns the remaining 2.
-- Executed live against supabase-target via Supabase MCP; everything rolls back.

BEGIN;

-- Fixtures: the tests run in the org "Ambra – testy" (the only test org on
-- supabase-target). The test part and its variant are created here and
-- rolled back with everything else.
INSERT INTO inventory_products (id, organization_id, name, base_unit_id)
VALUES ('00000000-0000-4000-8000-0000000fe364', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', 'RETEST part', '70672c45-7705-4b3f-91af-f892581246e1');
INSERT INTO inventory_variants (id, organization_id, product_id, sku)
VALUES ('fe364ce2-1f72-4df5-ab92-6361ec95e0da', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', '00000000-0000-4000-8000-0000000fe364', 'RETEST-STD');

SELECT plan(8);
CREATE TEMP TABLE fx (
  org uuid, branch uuid, e2e_user uuid, v_std uuid, unit uuid,
  loc uuid, jedn uuid, mag uuid, pz uuid, wz uuid, wz_line uuid, kwz uuid, kwz_number text
);
GRANT SELECT, UPDATE ON fx TO authenticated;
INSERT INTO fx SELECT
  '50dc463a-0164-4ccb-b9aa-5e5511975bb9'::uuid,
  gen_random_uuid(),
  '3282eefa-5f29-4f60-9143-97ad3111dfc3'::uuid,
  'fe364ce2-1f72-4df5-ab92-6361ec95e0da'::uuid,
  '70672c45-7705-4b3f-91af-f892581246e1'::uuid,
  gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), null, null, null, null, null;

CREATE TEMP TABLE test_log (seq serial, line text);
GRANT INSERT, SELECT ON test_log TO authenticated;
GRANT USAGE ON SEQUENCE test_log_seq_seq TO authenticated;

INSERT INTO test_log(line) SELECT ok(
  EXISTS (
    SELECT 1 FROM inventory_movement_types mt
    JOIN inventory_document_types dt ON dt.id = mt.document_type_id
    JOIN inventory_movement_type_effects e ON e.movement_type_id = mt.id
    WHERE mt.organization_id = (SELECT org FROM fx) AND mt.code = '202'
      AND mt.deleted_at IS NULL AND NOT mt.allows_manual_entry
      AND mt.requires_destination_location AND NOT mt.requires_source_location
      AND dt.code = 'KWZ' AND e.target = 'destination' AND e.balance_field = 'on_hand'
      AND e.direction = 'increase'),
  'T1: KWZ / 202 exists, flow-only, one effect: on_hand at the destination increases');

INSERT INTO branches (id, organization_id, name, branch_number)
SELECT branch, org, '156-kwz-branch', 997 FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory)
SELECT loc, org, branch, '156 regał', '156-L1', true FROM fx;
INSERT INTO branch_warehouses (id, organization_id, branch_id, code, name, order_prefix)
SELECT jedn, org, branch, '9156', '156 jednostka', 'ZL' FROM fx;
INSERT INTO unit_warehouses (id, organization_id, branch_id, unit_id, code, name)
SELECT mag, org, branch, jedn, '91561', '156 magazyn' FROM fx;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);

UPDATE fx SET pz = (inventory_create_and_finalize_receipt(
  (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 5, 'destination_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT mag FROM fx))),
  NULL, NULL, NULL, '156-PZ', NULL, NULL, (SELECT e2e_user FROM fx), '[]'::jsonb) ->> 'movement_id')::uuid;

UPDATE fx SET wz = (inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '201',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 3, 'source_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT mag FROM fx))),
  NULL, NULL, 'Klient 156', 'FV 156/2026', NULL, NULL, (SELECT e2e_user FROM fx)) ->> 'movement_id')::uuid;
UPDATE fx SET wz_line = (SELECT id FROM inventory_movement_lines WHERE movement_id = (SELECT wz FROM fx) LIMIT 1);

-- KWZ of 1
UPDATE fx SET kwz = r.movement_id, kwz_number = r.document_number
FROM (
  SELECT (j->>'movement_id')::uuid AS movement_id, j->>'document_number' AS document_number
  FROM (SELECT inventory_post_issue_correction(
    (SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx), (SELECT wz FROM fx),
    jsonb_build_array(jsonb_build_object('original_line_id', (SELECT wz_line FROM fx), 'quantity', 1)),
    'Klient zwrócił 1 szt.') AS j) s
) r;

INSERT INTO test_log(line) SELECT ok(
  (SELECT on_hand_quantity = 3 FROM inventory_balances
   WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_std FROM fx))
  AND (SELECT quantity = 3 FROM inventory_warehouse_stock
       WHERE warehouse_id = (SELECT mag FROM fx) AND variant_id = (SELECT v_std FROM fx)),
  'T2: 5 - 3 + 1: the KWZ puts 1 back on the shelf and into the magazyn');

INSERT INTO test_log(line) SELECT ok(
  (SELECT kwz_number FROM fx) ~ '^KWZ\(91561\)/1/[0-9]{2}/9156$'
  AND (SELECT reference_type = 'movement_correction' AND reference_id = (SELECT wz FROM fx)::text
       AND external_reference = (SELECT document_number FROM inventory_movement_headers WHERE id = (SELECT wz FROM fx))
       FROM inventory_movement_headers WHERE id = (SELECT kwz FROM fx))
  AND (SELECT count(*) = 1 FROM inventory_movement_correction_lines
       WHERE correction_movement_id = (SELECT kwz FROM fx) AND original_line_id = (SELECT wz_line FROM fx)
         AND quantity = 1),
  'T3: the KWZ is numbered per magazyn and linked to the WZ and its line: ' || COALESCE((SELECT kwz_number FROM fx), 'null'));

DO $$
BEGIN
  PERFORM inventory_post_issue_correction(
    (SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx), (SELECT wz FROM fx),
    jsonb_build_array(jsonb_build_object('original_line_id', (SELECT wz_line FROM fx), 'quantity', 3)),
    'za dużo');
  INSERT INTO test_log(line) SELECT fail('T4: expected returning more than is left to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM LIKE 'Only 2% left to correct on this line', 'T4: only 2 left to return: ' || SQLERRM);
END $$;

DO $$
BEGIN
  PERFORM inventory_post_issue_correction(
    (SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx), (SELECT pz FROM fx),
    jsonb_build_array(jsonb_build_object('original_line_id',
      (SELECT id FROM inventory_movement_lines WHERE movement_id = (SELECT pz FROM fx) LIMIT 1), 'quantity', 1)),
    'to nie WZ');
  INSERT INTO test_log(line) SELECT fail('T5: expected a KWZ against a PZ to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT is(SQLSTATE, '55000', 'T5: a KWZ only corrects a posted WZ');
END $$;

DO $$
BEGIN
  PERFORM inventory_reverse_movement((SELECT wz FROM fx), (SELECT e2e_user FROM fx), 'storno po zwrocie');
  INSERT INTO test_log(line) SELECT fail('T6: expected a storno of the corrected WZ to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLSTATE = '55000' AND SQLERRM LIKE '%posted corrections%',
    'T6: a corrected WZ is not reversed: ' || SQLERRM);
END $$;

SELECT inventory_post_issue_correction(
  (SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx), (SELECT wz FROM fx),
  jsonb_build_array(jsonb_build_object('original_line_id', (SELECT wz_line FROM fx), 'quantity', 2)),
  'Klient zwrócił resztę');

INSERT INTO test_log(line) SELECT ok(
  (SELECT on_hand_quantity = 5 FROM inventory_balances
   WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_std FROM fx))
  AND (SELECT quantity = 5 FROM inventory_warehouse_stock
       WHERE warehouse_id = (SELECT mag FROM fx) AND variant_id = (SELECT v_std FROM fx)),
  'T7: a second KWZ returns the remaining 2: back to 5');

INSERT INTO test_log(line) SELECT ok(
  (SELECT status = 'posted' FROM inventory_movement_headers WHERE id = (SELECT wz FROM fx))
  AND (SELECT count(*) = 1 FROM inventory_movement_lines WHERE movement_id = (SELECT wz FROM fx)
       AND quantity = 3 AND deleted_at IS NULL),
  'T8: the WZ itself is untouched');

RESET ROLE;

DO $$
BEGIN
  RAISE EXCEPTION 'PGTAP 156 (rolled back): not ok = %, total = %. Failing: %',
    (SELECT count(*) FILTER (WHERE line NOT LIKE 'ok %') FROM test_log),
    (SELECT count(*) FROM test_log),
    COALESCE((SELECT string_agg(split_part(line, E'\n', 1), ' | ' ORDER BY seq)
              FROM test_log WHERE line NOT LIKE 'ok %'), 'none');
END $$;

ROLLBACK;
