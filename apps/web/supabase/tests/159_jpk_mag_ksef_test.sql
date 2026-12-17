-- ============================================================================
-- TEST: JPK_MAG(2) export, tax profile, invoice / KSeF on posted documents
-- ============================================================================
-- Magazyn A gets a PZ of 5 at 10 zł, a shelf move inside A (drops out of
-- JPK), an MM of 2 to magazyn B, an RW of 1 and its storno. The export of A
-- holds PZ, MMWY and RW (the storno as -1); the export of B one MMWE from A.
-- Invoice and KSeF numbers are filled once on the PZ and show in the export;
-- a second value, a bad KSeF number and a direct update are refused.
-- Executed live against supabase-target via Supabase MCP; everything rolls back.

BEGIN;

INSERT INTO inventory_products (id, organization_id, name, base_unit_id)
VALUES ('00000000-0000-4000-8000-0000000fe364', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', 'RETEST part', '70672c45-7705-4b3f-91af-f892581246e1');
INSERT INTO inventory_variants (id, organization_id, product_id, sku)
VALUES ('fe364ce2-1f72-4df5-ab92-6361ec95e0da', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', '00000000-0000-4000-8000-0000000fe364', 'RETEST-STD');

SELECT plan(13);

CREATE TEMP TABLE fx (
  org uuid, branch uuid, e2e_user uuid, v_std uuid, unit uuid,
  loc uuid, loc2 uuid, j1 uuid, m1 uuid, m2 uuid,
  pz uuid, rw uuid, exp_a jsonb, exp_b jsonb
);
GRANT SELECT, UPDATE ON fx TO authenticated;
INSERT INTO fx SELECT
  '50dc463a-0164-4ccb-b9aa-5e5511975bb9'::uuid,
  gen_random_uuid(),
  '3282eefa-5f29-4f60-9143-97ad3111dfc3'::uuid,
  'fe364ce2-1f72-4df5-ab92-6361ec95e0da'::uuid,
  '70672c45-7705-4b3f-91af-f892581246e1'::uuid,
  gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
  null, null, null, null;

CREATE TEMP TABLE test_log (seq serial, line text);
GRANT INSERT, SELECT ON test_log TO authenticated;
GRANT USAGE ON SEQUENCE test_log_seq_seq TO authenticated;

INSERT INTO branches (id, organization_id, name, branch_number)
SELECT branch, org, '159-branch', 994 FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory)
SELECT loc, org, branch, '159 regał 1', '159-A', true FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory)
SELECT loc2, org, branch, '159 regał 2', '159-B', true FROM fx;
INSERT INTO branch_warehouses (id, organization_id, branch_id, code, name, order_prefix)
SELECT j1, org, branch, '9159', '159 jednostka', 'ZL' FROM fx;
INSERT INTO unit_warehouses (id, organization_id, branch_id, unit_id, code, name)
SELECT m1, org, branch, j1, '91591', '159 magazyn A' FROM fx;
INSERT INTO unit_warehouses (id, organization_id, branch_id, unit_id, code, name)
SELECT m2, org, branch, j1, '91592', '159 magazyn B' FROM fx;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);

-- 1. Tax profile -----------------------------------------------------------------

SELECT organization_tax_profile_upsert((SELECT org FROM fx), jsonb_build_object(
  'nip', '526-587-76-35', 'full_name', 'Ambra testy sp. z o.o.', 'wojewodztwo', 'mazowieckie',
  'powiat', 'Warszawa', 'gmina', 'Warszawa', 'ulica', 'Prosta', 'nr_domu', '1',
  'miejscowosc', 'Warszawa', 'kod_pocztowy', '00-001', 'kod_urzedu', '1471'));

INSERT INTO test_log(line) SELECT ok(
  (SELECT nip = '5265877635' AND jpk_mag_method = 2 AND regon IS NULL
   FROM organization_tax_profiles WHERE organization_id = (SELECT org FROM fx)),
  'T1: the tax profile is saved, NIP without dashes, method 2 by default');

DO $$
BEGIN
  PERFORM organization_tax_profile_upsert((SELECT org FROM fx), jsonb_build_object(
    'nip', '123', 'full_name', 'X', 'wojewodztwo', 'm', 'powiat', 'p', 'gmina', 'g',
    'nr_domu', '1', 'miejscowosc', 'W', 'kod_pocztowy', '00-001', 'kod_urzedu', '1471'));
  INSERT INTO test_log(line) SELECT fail('T2: expected a short NIP to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT is(SQLSTATE, '23514', 'T2: a NIP that is not 10 digits is refused');
END $$;

-- 2. Documents --------------------------------------------------------------------

UPDATE fx SET pz = (inventory_create_and_finalize_receipt(
  (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 5, 'unit_cost', 10, 'destination_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT m1 FROM fx))),
  NULL, NULL, 'Dostawca 159', '159-PZ', NULL, NULL, (SELECT e2e_user FROM fx), NULL) ->> 'movement_id')::uuid;

-- Shelf move inside magazyn A: nets to zero in A.
SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '801',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 1, 'source_location_id', (SELECT loc FROM fx), 'destination_location_id', (SELECT loc2 FROM fx),
    'warehouse_id', (SELECT m1 FROM fx))),
  NULL, NULL, NULL, '159-BIN', NULL, NULL, (SELECT e2e_user FROM fx));

-- MM A -> B on the same shelf.
SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '801',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 2, 'source_location_id', (SELECT loc FROM fx), 'destination_location_id', (SELECT loc FROM fx),
    'warehouse_id', (SELECT m1 FROM fx), 'destination_warehouse_id', (SELECT m2 FROM fx))),
  NULL, NULL, NULL, '159-MM', NULL, NULL, (SELECT e2e_user FROM fx));

UPDATE fx SET rw = (inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '291',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_std FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 1, 'source_location_id', (SELECT loc FROM fx), 'warehouse_id', (SELECT m1 FROM fx))),
  NULL, NULL, 'Lakiernia', NULL, '159 zużycie własne', NULL, (SELECT e2e_user FROM fx)) ->> 'movement_id')::uuid;

SELECT inventory_reverse_movement((SELECT rw FROM fx), (SELECT e2e_user FROM fx), '159 pomyłka RW');

-- 3. Invoice / KSeF on the PZ ------------------------------------------------------------

SELECT inventory_set_document_invoice((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT pz FROM fx),
  'FV/159/1', '5265877635-20261217-0a1b2c-d3e4f5-7a', DATE '2026-12-16');

INSERT INTO test_log(line) SELECT ok(
  (SELECT invoice_reference = 'FV/159/1' AND ksef_reference = '5265877635-20261217-0A1B2C-D3E4F5-7A'
     AND invoice_date = DATE '2026-12-16'
   FROM inventory_movement_headers WHERE id = (SELECT pz FROM fx)),
  'T3: invoice, KSeF number (upper case) and invoice date are filled on the posted PZ');

DO $$
BEGIN
  PERFORM inventory_set_document_invoice((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT pz FROM fx),
    'FV/159/2', NULL, NULL);
  INSERT INTO test_log(line) SELECT fail('T4: expected a second invoice number to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT is(SQLSTATE, '55000', 'T4: a filled invoice number cannot be changed');
END $$;

DO $$
BEGIN
  PERFORM inventory_set_document_invoice((SELECT e2e_user FROM fx), (SELECT org FROM fx), (SELECT rw FROM fx),
    NULL, '123-20261217-ABCDEF-ABCDEF-AB', NULL);
  INSERT INTO test_log(line) SELECT fail('T5: expected a bad KSeF number to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT is(SQLSTATE, '22023', 'T5: a KSeF number that does not match the pattern is refused');
END $$;

-- 4. Export --------------------------------------------------------------------------------

UPDATE fx SET exp_a = inventory_jpk_mag_export((SELECT org FROM fx), (SELECT m1 FROM fx), current_date - 1, current_date + 1),
              exp_b = inventory_jpk_mag_export((SELECT org FROM fx), (SELECT m2 FROM fx), current_date - 1, current_date + 1);

INSERT INTO test_log(line) SELECT is(
  (SELECT string_agg(d->>'section', ',' ORDER BY d->>'section', d->>'movement_type_code')
   FROM jsonb_array_elements((SELECT exp_a FROM fx)->'documents') d),
  'MMWY,PZ,RW,RW',
  'T6: magazyn A: PZ, MMWY, RW and its storno; the shelf move drops out');

INSERT INTO test_log(line) SELECT ok(
  (SELECT d->>'counterparty' = 'Dostawca 159'
     AND (d->>'total_value')::numeric = 50
     AND (d->'lines'->0->>'quantity')::numeric = 5
     AND (d->'lines'->0->>'unit_price')::numeric = 10
     AND d->'lines'->0->>'code' = 'RETEST-STD'
     AND d->>'invoice_reference' = 'FV/159/1'
     AND d->>'ksef_reference' = '5265877635-20261217-0A1B2C-D3E4F5-7A'
   FROM jsonb_array_elements((SELECT exp_a FROM fx)->'documents') d WHERE d->>'section' = 'PZ'),
  'T7: the PZ carries supplier, 5 × 10 = 50, invoice and KSeF number');

INSERT INTO test_log(line) SELECT ok(
  (SELECT array_agg((d->'lines'->0->>'quantity')::numeric ORDER BY d->>'movement_type_code')
   FROM jsonb_array_elements((SELECT exp_a FROM fx)->'documents') d WHERE d->>'section' = 'RW')
  = ARRAY[1, -1]::numeric[],
  'T8: the RW shows 1 and its storno -1');

INSERT INTO test_log(line) SELECT ok(
  (SELECT (d->'lines'->0->>'quantity')::numeric = 2 FROM jsonb_array_elements((SELECT exp_a FROM fx)->'documents') d
   WHERE d->>'section' = 'MMWY'),
  'T9: the MM leaves magazyn A as MMWY of 2');

INSERT INTO test_log(line) SELECT ok(
  jsonb_array_length((SELECT exp_b FROM fx)->'documents') = 1
  AND (SELECT d->>'section' = 'MMWE' AND d->>'counterparty' = '159 magazyn A'
        AND (d->'lines'->0->>'quantity')::numeric = 2
       FROM jsonb_array_elements((SELECT exp_b FROM fx)->'documents') d),
  'T10: magazyn B: one MMWE of 2 from magazyn A');

INSERT INTO test_log(line) SELECT ok(
  (SELECT exp_a->'profile'->>'nip' = '5265877635' AND exp_a->'warehouse'->>'code' = '91591' FROM fx)
  AND jsonb_array_length(inventory_jpk_mag_export((SELECT org FROM fx), (SELECT m1 FROM fx),
        current_date - 400, current_date - 300)->'documents') = 0,
  'T11: the export carries the profile and magazyn; an earlier period is empty');

DO $$
BEGIN
  PERFORM inventory_jpk_mag_export((SELECT org FROM fx), (SELECT m1 FROM fx), current_date, current_date - 1);
  INSERT INTO test_log(line) SELECT fail('T12: expected a reversed period to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT is(SQLSTATE, '22023', 'T12: a period that ends before it starts is refused');
END $$;

RESET ROLE;

DO $$
BEGIN
  UPDATE inventory_movement_headers SET invoice_reference = 'FV/159/X' WHERE id = (SELECT rw FROM fx);
  INSERT INTO test_log(line) SELECT fail('T13: expected a direct invoice update to be refused');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT is(SQLSTATE, '42501', 'T13: a direct update of a posted header is still refused');
END $$;

DO $$
BEGIN
  RAISE EXCEPTION 'PGTAP 159 (rolled back): not ok = %, total = %. Failing: %',
    (SELECT count(*) FILTER (WHERE line NOT LIKE 'ok %') FROM test_log),
    (SELECT count(*) FROM test_log),
    COALESCE((SELECT string_agg(split_part(line, E'\n', 1), ' | ' ORDER BY seq)
              FROM test_log WHERE line NOT LIKE 'ok %'), 'none');
END $$;

ROLLBACK;
