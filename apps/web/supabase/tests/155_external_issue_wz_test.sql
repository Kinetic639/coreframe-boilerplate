-- ============================================================================
-- TEST: WZ, wydanie zewnętrzne do klienta (movement 201)
-- ============================================================================
-- The org has the WZ document type and movement type 201 with its effect and
-- editor policies (recipient required, source location required, no
-- destination). A PZ puts 5 parts into magazyn 91551; a WZ of 2 takes them
-- off the shelf and out of the magazyn and is numbered
-- WZ(91551)/<nr>/<rr>/9155. A WZ of more than the shelf holds is refused,
-- reserved parts cannot leave on a WZ, and the storno puts the 2 back.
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
  loc uuid, jedn uuid, mag uuid, wz uuid, wz_number text, kor uuid
);
GRANT SELECT, UPDATE ON fx TO authenticated;
INSERT INTO fx SELECT
  '50dc463a-0164-4ccb-b9aa-5e5511975bb9'::uuid,
  gen_random_uuid(),
  '3282eefa-5f29-4f60-9143-97ad3111dfc3'::uuid,
  'fe364ce2-1f72-4df5-ab92-6361ec95e0da'::uuid,
  '70672c45-7705-4b3f-91af-f892581246e1'::uuid,
  gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), null, null, null;

CREATE TEMP TABLE test_log (seq serial, line text);
GRANT INSERT, SELECT ON test_log TO authenticated;
GRANT USAGE ON SEQUENCE test_log_seq_seq TO authenticated;

-- 1. Catalog ------------------------------------------------------------------

INSERT INTO test_log(line) SELECT ok(
  EXISTS (
    SELECT 1 FROM inventory_movement_types mt
    JOIN inventory_document_types dt ON dt.id = mt.document_type_id
    JOIN inventory_movement_type_effects e ON e.movement_type_id = mt.id
    WHERE mt.organization_id = (SELECT org FROM fx) AND mt.code = '201'
      AND mt.deleted_at IS NULL AND mt.is_active AND mt.allows_manual_entry
      AND mt.category = 'issue' AND mt.requires_source_location
      AND NOT mt.requires_destination_location
      AND dt.code = 'WZ' AND e.target = 'source' AND e.balance_field = 'on_hand'
      AND e.direction = 'decrease'),
  'T1: WZ / 201 exists with one effect: on_hand at the source decreases');

INSERT INTO test_log(line) SELECT ok(
  (SELECT count(*) = 4 FROM inventory_movement_type_field_policies p
   WHERE p.organization_id = (SELECT org FROM fx) AND p.movement_type_code = '201'
     AND p.deleted_at IS NULL
     AND ((p.field_key IN ('header.recipient_name', 'line.source_location_id', 'line.quantity')
           AND p.policy = 'required')
          OR (p.field_key = 'line.destination_location_id' AND p.policy = 'forbidden'))),
  'T2: editor policies: recipient, source location and quantity required, no destination');

INSERT INTO test_log(line) SELECT is(
  inventory_ensure_external_issue_type_internal((SELECT org FROM fx)),
  (SELECT id FROM inventory_movement_types
   WHERE organization_id = (SELECT org FROM fx) AND code = '201' AND deleted_at IS NULL),
  'T3: ensuring the type again changes nothing');

-- 2. Stock --------------------------------------------------------------------

INSERT INTO branches (id, organization_id, name, branch_number)
SELECT branch, org, '155-wz-branch', 996 FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory)
SELECT loc, org, branch, '155 regał', '155-L1', true FROM fx;
INSERT INTO branch_warehouses (id, organization_id, branch_id, code, name, order_prefix)
SELECT jedn, org, branch, '9155', '155 jednostka', 'ZL' FROM fx;
INSERT INTO unit_warehouses (id, organization_id, branch_id, unit_id, code, name)
SELECT mag, org, branch, jedn, '91551', '155 magazyn' FROM fx;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);

SELECT inventory_create_and_finalize_receipt(
  (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 5, 'destination_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT mag FROM fx))),
  NULL, NULL, NULL, '155-PZ', NULL, NULL, (SELECT e2e_user FROM fx), '[]'::jsonb);

-- 3. WZ of 2 --------------------------------------------------------------------

UPDATE fx SET wz = r.movement_id, wz_number = r.document_number
FROM (
  SELECT (j->>'movement_id')::uuid AS movement_id, j->>'document_number' AS document_number
  FROM (SELECT inventory_create_and_finalize(
    (SELECT org FROM fx), (SELECT branch FROM fx), '201',
    jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
      'quantity', 2, 'source_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT mag FROM fx))),
    NULL, NULL, 'Klient 155', 'FV 155/2026', NULL, NULL, (SELECT e2e_user FROM fx)) AS j) s
) r;

INSERT INTO test_log(line) SELECT ok(
  (SELECT on_hand_quantity = 3 FROM inventory_balances
   WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_std FROM fx))
  AND (SELECT quantity = 3 FROM inventory_warehouse_stock
       WHERE warehouse_id = (SELECT mag FROM fx) AND variant_id = (SELECT v_std FROM fx)),
  'T4: the WZ takes 2 off the shelf and out of the magazyn');

INSERT INTO test_log(line) SELECT ok(
  (SELECT wz_number FROM fx) ~ '^WZ\(91551\)/1/[0-9]{2}/9155$',
  'T5: the WZ is numbered WZ(magazyn)/nr/rr/jednostka: ' || COALESCE((SELECT wz_number FROM fx), 'null'));

-- 4. Refusals -------------------------------------------------------------------

DO $$
BEGIN
  PERFORM inventory_create_and_finalize(
    (SELECT org FROM fx), (SELECT branch FROM fx), '201',
    jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
      'quantity', 4, 'source_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT mag FROM fx))),
    NULL, NULL, 'Klient 155', NULL, NULL, NULL, (SELECT e2e_user FROM fx));
  INSERT INTO test_log(line) SELECT ok(false, 'T6: a WZ of more than the shelf holds is refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(true, 'T6: a WZ of more than the shelf holds is refused (' || SQLERRM || ')');
END $$;

-- Block 2 of the 3 left (damaged): only 1 is available, a WZ of 2 is refused.
SELECT inventory_block_stock((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'location_id', (SELECT loc FROM fx), 'quantity', 2)),
  'damaged', '155 pęknięte', NULL, NULL, NULL);

DO $$
BEGIN
  PERFORM inventory_create_and_finalize(
    (SELECT org FROM fx), (SELECT branch FROM fx), '201',
    jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
      'quantity', 2, 'source_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT mag FROM fx))),
    NULL, NULL, 'Klient 155', NULL, NULL, NULL, (SELECT e2e_user FROM fx));
  INSERT INTO test_log(line) SELECT fail('T7: expected a WZ of blocked parts to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT is(SQLSTATE, 'P0003', 'T7: a WZ cannot take blocked parts: 2 > D 1');
END $$;

-- 5. Storno -----------------------------------------------------------------------

UPDATE fx SET kor = (inventory_reverse_movement((SELECT wz FROM fx), (SELECT e2e_user FROM fx), '155 pomyłka')
  ->> 'reversal_movement_id')::uuid;

INSERT INTO test_log(line) SELECT ok(
  (SELECT on_hand_quantity = 5 FROM inventory_balances
   WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_std FROM fx))
  AND (SELECT quantity = 5 FROM inventory_warehouse_stock
       WHERE warehouse_id = (SELECT mag FROM fx) AND variant_id = (SELECT v_std FROM fx)),
  'T8: the storno of the WZ puts 2 back on the shelf and into the magazyn');

INSERT INTO test_log(line) SELECT ok(
  (SELECT status = 'reversed' FROM inventory_movement_headers WHERE id = (SELECT wz FROM fx)),
  'T9: the WZ is marked reversed');

RESET ROLE;

DO $$
BEGIN
  RAISE EXCEPTION 'PGTAP 155 (rolled back): not ok = %, total = %. Failing: %',
    (SELECT count(*) FILTER (WHERE line NOT LIKE 'ok %') FROM test_log),
    (SELECT count(*) FROM test_log),
    COALESCE((SELECT string_agg(split_part(line, E'\n', 1), ' | ' ORDER BY seq)
              FROM test_log WHERE line NOT LIKE 'ok %'), 'none');
END $$;

ROLLBACK;
