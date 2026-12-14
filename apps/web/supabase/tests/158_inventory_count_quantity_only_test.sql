-- ============================================================================
-- TEST: stock counts by quantity only, without lots / serial numbers
-- (2026-12-14)
-- ============================================================================
-- One part on shelf 158-A: 5 without a lot and 3 in lot L158.
-- * Q1 the session has one line for the part, without a lot, expecting 8.
-- * Q2 counting 8 takes the book quantity of every lot together: no difference.
-- * Q3 counting 9 gives a difference of +1.
-- * Q4 the session with that difference is approved (no lot refusal).
-- Executed live against supabase-target via Supabase MCP; everything rolls back.

BEGIN;

SELECT plan(4);

CREATE TEMP TABLE fx (
  org uuid, branch uuid, e2e_user uuid, unit uuid, loc uuid,
  p1 uuid, v1 uuid, lot uuid, cs uuid
);
GRANT SELECT, UPDATE ON fx TO authenticated;
INSERT INTO fx SELECT
  '50dc463a-0164-4ccb-b9aa-5e5511975bb9'::uuid,
  gen_random_uuid(),
  '3282eefa-5f29-4f60-9143-97ad3111dfc3'::uuid,
  '70672c45-7705-4b3f-91af-f892581246e1'::uuid,
  gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
  NULL;

CREATE TEMP TABLE test_log (seq serial, line text);
GRANT INSERT, SELECT ON test_log TO authenticated;
GRANT USAGE ON SEQUENCE test_log_seq_seq TO authenticated;

INSERT INTO inventory_products (id, organization_id, name, base_unit_id)
SELECT p1, org, 'Q158 part', unit FROM fx;
INSERT INTO inventory_variants (id, organization_id, product_id, sku)
SELECT v1, org, p1, 'Q158-PART' FROM fx;
INSERT INTO inventory_lots (id, organization_id, product_id, variant_id, lot_number)
SELECT lot, org, p1, v1, 'L158' FROM fx;

INSERT INTO branches (id, organization_id, name, branch_number)
SELECT branch, org, '158-branch', 998 FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory)
SELECT loc, org, branch, '158 regał A', '158-A', true FROM fx;

-- 3 pcs in lot L158, written as the movement engine would.
SELECT set_config('ambra.inventory_movement_engine', 'on', true);
INSERT INTO inventory_balances (organization_id, branch_id, location_id, variant_id, lot_id, on_hand_quantity)
SELECT org, branch, loc, v1, lot, 3 FROM fx;
SELECT set_config('ambra.inventory_movement_engine', 'off', true);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);

-- 5 pcs without a lot.
SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '101',
  jsonb_build_array(
    jsonb_build_object('variant_id', (SELECT v1 FROM fx), 'unit_id', (SELECT unit FROM fx), 'quantity', 5, 'destination_location_id', (SELECT loc FROM fx))),
  NULL, NULL, NULL, '158-PZ1', NULL, NULL, (SELECT e2e_user FROM fx));

UPDATE fx SET cs = (inventory_create_count_session(
  (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_object('count_type', 'location', 'location_ids', jsonb_build_array((SELECT loc FROM fx))),
  '158', (SELECT e2e_user FROM fx)) ->> 'count_session_id')::uuid;

-- Q1
INSERT INTO test_log(line) SELECT ok(
  (SELECT count(*) = 1 AND bool_and(lot_id IS NULL AND serial_id IS NULL) AND sum(expected_quantity) = 8
   FROM inventory_count_lines WHERE count_session_id = (SELECT cs FROM fx)),
  'Q1: one line without a lot expecting 8');

-- Q2
INSERT INTO test_log(line) SELECT ok(
  (SELECT (r ->> 'expected_quantity')::numeric = 8 AND (r ->> 'variance_quantity')::numeric = 0
   FROM (SELECT inventory_count_record_line(
     (SELECT id FROM inventory_count_lines WHERE count_session_id = (SELECT cs FROM fx)),
     '{"counted_quantity": 8, "status": "counted"}'::jsonb, (SELECT branch FROM fx)) AS r) x),
  'Q2: counting 8 against every lot together gives no difference');

-- Q3
INSERT INTO test_log(line) SELECT ok(
  (SELECT (r ->> 'variance_quantity')::numeric = 1
   FROM (SELECT inventory_count_record_line(
     (SELECT id FROM inventory_count_lines WHERE count_session_id = (SELECT cs FROM fx)),
     '{"counted_quantity": 9, "status": "counted", "reason_code": "unexpected_surplus"}'::jsonb,
     (SELECT branch FROM fx)) AS r) x),
  'Q3: counting 9 gives +1');

-- Q4
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM inventory_count_record_line(
    (SELECT id FROM inventory_count_lines WHERE count_session_id = (SELECT cs FROM fx)),
    '{"status": "approved"}'::jsonb, (SELECT branch FROM fx));
  r := inventory_approve_count_session((SELECT cs FROM fx), (SELECT e2e_user FROM fx));
  INSERT INTO test_log(line) SELECT ok(
    r ->> 'status' = 'approved' AND (r ->> 'increase_lines')::int = 1,
    'Q4: approved ' || r::text);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT fail('Q4: ' || SQLERRM);
END $$;

RESET ROLE;

DO $$
BEGIN
  RAISE EXCEPTION 'PGTAP 158 (rolled back): not ok = %, total = %. Log: %',
    (SELECT count(*) FILTER (WHERE line NOT LIKE 'ok %') FROM test_log),
    (SELECT count(*) FROM test_log),
    (SELECT string_agg(split_part(line, E'\n', 1), ' | ' ORDER BY seq) FROM test_log);
END $$;

ROLLBACK;
