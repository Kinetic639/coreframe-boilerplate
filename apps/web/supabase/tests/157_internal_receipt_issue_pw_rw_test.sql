-- ============================================================================
-- TEST: PW / RW ogólne, przychód i rozchód wewnętrzny (movements 501 / 291)
-- ============================================================================
-- The org has PW / 501 (destination on_hand up) and RW / 291 (source on_hand
-- down) with editor policies: the note required, no CRM party. A PW of 5
-- into magazyn 91571 is numbered PW(91571)/<nr>/<rr>/9157; an RW of 2 takes
-- them off the shelf and is numbered RW(91571)/<nr>/<rr>/9157 (no WU, no
-- repair order needed). An RW of more than the shelf holds is refused, the
-- storno of the RW puts the 2 back, and the storno of the PW takes 5 out.
-- Executed live against supabase-target via Supabase MCP; everything rolls back.

BEGIN;

-- Fixtures: the tests run in the org "Ambra – testy" (the only test org on
-- supabase-target). The test part and its variant are created here and
-- rolled back with everything else.
INSERT INTO inventory_products (id, organization_id, name, base_unit_id)
VALUES ('00000000-0000-4000-8000-0000000fe364', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', 'RETEST part', '70672c45-7705-4b3f-91af-f892581246e1');
INSERT INTO inventory_variants (id, organization_id, product_id, sku)
VALUES ('fe364ce2-1f72-4df5-ab92-6361ec95e0da', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', '00000000-0000-4000-8000-0000000fe364', 'RETEST-STD');

SELECT plan(10);

CREATE TEMP TABLE fx (
  org uuid, branch uuid, e2e_user uuid, v_std uuid, unit uuid,
  loc uuid, jedn uuid, mag uuid, pw uuid, pw_number text, rw uuid, rw_number text
);
GRANT SELECT, UPDATE ON fx TO authenticated;
INSERT INTO fx SELECT
  '50dc463a-0164-4ccb-b9aa-5e5511975bb9'::uuid,
  gen_random_uuid(),
  '3282eefa-5f29-4f60-9143-97ad3111dfc3'::uuid,
  'fe364ce2-1f72-4df5-ab92-6361ec95e0da'::uuid,
  '70672c45-7705-4b3f-91af-f892581246e1'::uuid,
  gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), null, null, null, null;

CREATE TEMP TABLE test_log (seq serial, line text);
GRANT INSERT, SELECT ON test_log TO authenticated;
GRANT USAGE ON SEQUENCE test_log_seq_seq TO authenticated;

-- 1. Catalog ------------------------------------------------------------------

INSERT INTO test_log(line) SELECT ok(
  EXISTS (
    SELECT 1 FROM inventory_movement_types mt
    JOIN inventory_document_types dt ON dt.id = mt.document_type_id
    JOIN inventory_movement_type_effects e ON e.movement_type_id = mt.id
    WHERE mt.organization_id = (SELECT org FROM fx) AND mt.code = '291'
      AND mt.deleted_at IS NULL AND mt.is_active AND mt.allows_manual_entry
      AND mt.category = 'issue' AND mt.requires_source_location
      AND dt.code = 'RW' AND e.target = 'source' AND e.direction = 'decrease')
  AND EXISTS (
    SELECT 1 FROM inventory_movement_types mt
    JOIN inventory_document_types dt ON dt.id = mt.document_type_id
    JOIN inventory_movement_type_effects e ON e.movement_type_id = mt.id
    WHERE mt.organization_id = (SELECT org FROM fx) AND mt.code = '501'
      AND mt.deleted_at IS NULL AND mt.is_active AND mt.allows_manual_entry
      AND mt.category = 'receipt' AND mt.requires_destination_location
      AND dt.code = 'PW' AND e.target = 'destination' AND e.direction = 'increase'),
  'T1: RW / 291 (source down) and PW / 501 (destination up) exist, both manual');

INSERT INTO test_log(line) SELECT ok(
  (SELECT count(*) = 8 FROM inventory_movement_type_field_policies p
   WHERE p.organization_id = (SELECT org FROM fx) AND p.deleted_at IS NULL
     AND ((p.movement_type_code IN ('291', '501') AND p.field_key = 'header.note' AND p.policy = 'required')
       OR (p.movement_type_code = '291' AND p.field_key = 'line.source_location_id' AND p.policy = 'required')
       OR (p.movement_type_code = '291' AND p.field_key = 'line.destination_location_id' AND p.policy = 'forbidden')
       OR (p.movement_type_code = '291' AND p.field_key = 'header.sender_name' AND p.policy = 'required')
       OR (p.movement_type_code = '501' AND p.field_key = 'line.destination_location_id' AND p.policy = 'required')
       OR (p.movement_type_code = '501' AND p.field_key = 'line.source_location_id' AND p.policy = 'forbidden')
       OR (p.movement_type_code = '501' AND p.field_key = 'header.recipient_name' AND p.policy = 'required'))),
  'T2: editor policies: note required, RW from a source, PW to a destination');

SELECT inventory_ensure_internal_receipt_issue_types_internal((SELECT org FROM fx));
INSERT INTO test_log(line) SELECT ok(
  (SELECT count(*) = 2 FROM inventory_movement_types
   WHERE organization_id = (SELECT org FROM fx) AND code IN ('291', '501') AND deleted_at IS NULL),
  'T3: ensuring the types again changes nothing');

-- 2. Stock --------------------------------------------------------------------

INSERT INTO branches (id, organization_id, name, branch_number)
SELECT branch, org, '157-pwrw-branch', 994 FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory)
SELECT loc, org, branch, '157 regał', '157-L1', true FROM fx;
INSERT INTO branch_warehouses (id, organization_id, branch_id, code, name, order_prefix)
SELECT jedn, org, branch, '9157', '157 jednostka', 'ZL' FROM fx;
INSERT INTO unit_warehouses (id, organization_id, branch_id, unit_id, code, name)
SELECT mag, org, branch, jedn, '91571', '157 magazyn' FROM fx;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);

-- 3. PW of 5 ------------------------------------------------------------------

UPDATE fx SET pw = r.movement_id, pw_number = r.document_number
FROM (
  SELECT (j->>'movement_id')::uuid AS movement_id, j->>'document_number' AS document_number
  FROM (SELECT inventory_create_and_finalize(
    (SELECT org FROM fx), (SELECT branch FROM fx), '501',
    jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
      'quantity', 5, 'destination_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT mag FROM fx))),
    NULL, NULL, NULL, NULL, '157 znalezione przy remanencie', NULL, (SELECT e2e_user FROM fx)) AS j) s
) r;

INSERT INTO test_log(line) SELECT ok(
  (SELECT on_hand_quantity = 5 FROM inventory_balances
   WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_std FROM fx))
  AND (SELECT quantity = 5 FROM inventory_warehouse_stock
       WHERE warehouse_id = (SELECT mag FROM fx) AND variant_id = (SELECT v_std FROM fx)),
  'T4: the PW puts 5 on the shelf and into the magazyn');

INSERT INTO test_log(line) SELECT ok(
  (SELECT pw_number FROM fx) ~ '^PW\(91571\)/1/[0-9]{2}/9157$',
  'T5: the PW is numbered PW(magazyn)/nr/rr/jednostka: ' || COALESCE((SELECT pw_number FROM fx), 'null'));

-- 4. RW of 2 ------------------------------------------------------------------

UPDATE fx SET rw = r.movement_id, rw_number = r.document_number
FROM (
  SELECT (j->>'movement_id')::uuid AS movement_id, j->>'document_number' AS document_number
  FROM (SELECT inventory_create_and_finalize(
    (SELECT org FROM fx), (SELECT branch FROM fx), '291',
    jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
      'quantity', 2, 'source_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT mag FROM fx))),
    NULL, NULL, 'Lakiernia', NULL, '157 zużycie własne', NULL, (SELECT e2e_user FROM fx)) AS j) s
) r;

INSERT INTO test_log(line) SELECT ok(
  (SELECT on_hand_quantity = 3 FROM inventory_balances
   WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_std FROM fx))
  AND (SELECT quantity = 3 FROM inventory_warehouse_stock
       WHERE warehouse_id = (SELECT mag FROM fx) AND variant_id = (SELECT v_std FROM fx)),
  'T6: the RW takes 2 off the shelf and out of the magazyn, with no repair order');

INSERT INTO test_log(line) SELECT ok(
  (SELECT rw_number FROM fx) ~ '^RW\(91571\)/1/[0-9]{2}/9157$',
  'T7: the RW is numbered RW(magazyn)/nr/rr/jednostka: ' || COALESCE((SELECT rw_number FROM fx), 'null'));

DO $$
BEGIN
  PERFORM inventory_create_and_finalize(
    (SELECT org FROM fx), (SELECT branch FROM fx), '291',
    jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
      'quantity', 4, 'source_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT mag FROM fx))),
    NULL, NULL, NULL, NULL, '157 za dużo', NULL, (SELECT e2e_user FROM fx));
  INSERT INTO test_log(line) SELECT fail('T8: expected an RW of more than the shelf holds to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT is(SQLSTATE, 'P0003', 'T8: an RW of more than the shelf holds is refused: 4 > 3');
END $$;

-- 5. Storno -------------------------------------------------------------------

SELECT inventory_reverse_movement((SELECT rw FROM fx), (SELECT e2e_user FROM fx), '157 pomyłka RW');
INSERT INTO test_log(line) SELECT ok(
  (SELECT on_hand_quantity = 5 FROM inventory_balances
   WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_std FROM fx))
  AND (SELECT status = 'reversed' FROM inventory_movement_headers WHERE id = (SELECT rw FROM fx)),
  'T9: the storno of the RW puts the 2 back');

SELECT inventory_reverse_movement((SELECT pw FROM fx), (SELECT e2e_user FROM fx), '157 pomyłka PW');
INSERT INTO test_log(line) SELECT ok(
  (SELECT on_hand_quantity = 0 FROM inventory_balances
   WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_std FROM fx))
  AND (SELECT quantity = 0 FROM inventory_warehouse_stock
       WHERE warehouse_id = (SELECT mag FROM fx) AND variant_id = (SELECT v_std FROM fx)),
  'T10: the storno of the PW takes the 5 out again');

RESET ROLE;

DO $$
BEGIN
  RAISE EXCEPTION 'PGTAP 157 (rolled back): not ok = %, total = %. Failing: %',
    (SELECT count(*) FILTER (WHERE line NOT LIKE 'ok %') FROM test_log),
    (SELECT count(*) FROM test_log),
    COALESCE((SELECT string_agg(split_part(line, E'\n', 1), ' | ' ORDER BY seq)
              FROM test_log WHERE line NOT LIKE 'ok %'), 'none');
END $$;

ROLLBACK;
