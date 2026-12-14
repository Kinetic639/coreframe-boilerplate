-- ============================================================================
-- TEST: scanning any code, value of the differences, photo on count lines
-- (2026-12-14)
-- ============================================================================
-- Two parts on shelf 157-A, one part with an EAN that is not on the shelf.
-- * R1 the code of a location of the branch → the location.
-- * R2 a SKU (any letter case) → the item with its line in the session.
-- * R3 an EAN set on the product → its variant, not on the list (no lines).
-- * R4 an unknown code → unknown.
-- * R5 a session asked for with another branch is not found.
-- * V1 value of the differences: +2 × 10.00 and −1 × 4.00 → surplus 20,
--      shortage −4, net 16; a difference without a cost is counted apart.
-- * P1 the count line carries the product id and its main photo.
-- Executed live against supabase-target via Supabase MCP; everything rolls back.

BEGIN;

SELECT plan(7);

CREATE TEMP TABLE fx (
  org uuid, branch uuid, other_branch uuid, e2e_user uuid, unit uuid, loc uuid,
  p1 uuid, p2 uuid, p3 uuid, v1 uuid, v2 uuid, v3 uuid, cs uuid
);
GRANT SELECT, UPDATE ON fx TO authenticated;
INSERT INTO fx SELECT
  '50dc463a-0164-4ccb-b9aa-5e5511975bb9'::uuid,
  gen_random_uuid(), gen_random_uuid(),
  '3282eefa-5f29-4f60-9143-97ad3111dfc3'::uuid,
  '70672c45-7705-4b3f-91af-f892581246e1'::uuid,
  gen_random_uuid(),
  gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
  gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
  NULL;

CREATE TEMP TABLE test_log (seq serial, line text);
GRANT INSERT, SELECT ON test_log TO authenticated;
GRANT USAGE ON SEQUENCE test_log_seq_seq TO authenticated;

INSERT INTO inventory_products (id, organization_id, name, base_unit_id)
SELECT p, org, n, unit FROM fx,
  LATERAL (VALUES (p1, 'R157 one'), (p2, 'R157 two'), (p3, 'R157 stray')) AS t(p, n);
INSERT INTO inventory_variants (id, organization_id, product_id, sku)
SELECT v, org, p, s FROM fx,
  LATERAL (VALUES (v1, p1, 'R157-ONE'), (v2, p2, 'R157-TWO'), (v3, p3, 'R157-STRAY')) AS t(v, p, s);
INSERT INTO inventory_product_identifiers (organization_id, product_id, identifier_type, identifier_value)
SELECT org, p3, 'ean', '5901570000157' FROM fx;
INSERT INTO inventory_item_images (organization_id, product_id, storage_bucket, storage_path, public_url, is_primary)
SELECT org, p1, 'inventory-item-images', org || '/r157/one.jpg', 'https://example.test/r157/one.jpg', true FROM fx;

INSERT INTO branches (id, organization_id, name, branch_number)
SELECT branch, org, '157-branch', 997 FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory)
SELECT loc, org, branch, '157 regał A', '157-A', true FROM fx;

-- Costs: part one 10.00, part two none.
INSERT INTO inventory_variant_costs (organization_id, branch_id, variant_id, average_unit_cost, total_quantity, total_value, currency)
SELECT org, branch, v1, 10, 5, 50, 'PLN' FROM fx;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);

SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '101',
  jsonb_build_array(
    jsonb_build_object('variant_id', (SELECT v1 FROM fx), 'unit_id', (SELECT unit FROM fx), 'quantity', 5, 'destination_location_id', (SELECT loc FROM fx)),
    jsonb_build_object('variant_id', (SELECT v2 FROM fx), 'unit_id', (SELECT unit FROM fx), 'quantity', 5, 'destination_location_id', (SELECT loc FROM fx))),
  NULL, NULL, NULL, '157-PZ1', NULL, NULL, (SELECT e2e_user FROM fx));

UPDATE fx SET cs = (inventory_create_count_session(
  (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_object('count_type', 'location', 'location_ids', jsonb_build_array((SELECT loc FROM fx))),
  '157', (SELECT e2e_user FROM fx)) ->> 'count_session_id')::uuid;

-- R1
INSERT INTO test_log(line) SELECT ok(
  (SELECT r ->> 'kind' = 'location' AND r ->> 'location_id' = (SELECT loc FROM fx)::text
   FROM (SELECT inventory_count_resolve_code((SELECT cs FROM fx), ' 157-a ', (SELECT branch FROM fx)) AS r) x),
  'R1: a location code finds the location');

-- R2
INSERT INTO test_log(line) SELECT ok(
  (SELECT r ->> 'kind' = 'variant'
      AND r -> 'variants' -> 0 ->> 'variant_id' = (SELECT v1 FROM fx)::text
      AND jsonb_array_length(r -> 'variants' -> 0 -> 'line_ids') = 1
   FROM (SELECT inventory_count_resolve_code((SELECT cs FROM fx), 'r157-one', (SELECT branch FROM fx)) AS r) x),
  'R2: a SKU finds the item and its line');

-- R3
INSERT INTO test_log(line) SELECT ok(
  (SELECT r ->> 'kind' = 'variant'
      AND r -> 'variants' -> 0 ->> 'variant_id' = (SELECT v3 FROM fx)::text
      AND r -> 'variants' -> 0 ->> 'unit_id' = (SELECT unit FROM fx)::text
      AND jsonb_array_length(r -> 'variants' -> 0 -> 'line_ids') = 0
   FROM (SELECT inventory_count_resolve_code((SELECT cs FROM fx), '5901570000157', (SELECT branch FROM fx)) AS r) x),
  'R3: an EAN finds an item that is not on the list');

-- R4
INSERT INTO test_log(line) SELECT ok(
  inventory_count_resolve_code((SELECT cs FROM fx), 'NO-SUCH-CODE-157', (SELECT branch FROM fx)) ->> 'kind' = 'unknown',
  'R4: an unknown code is unknown');

-- R5
DO $$
BEGIN
  PERFORM inventory_count_resolve_code((SELECT cs FROM fx), '157-A', (SELECT other_branch FROM fx));
  INSERT INTO test_log(line) SELECT fail('R5: a session of another branch was used');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ 'session not found', 'R5: ' || SQLERRM);
END $$;

-- V1: part one counted 7 (+2), part two counted 4 (−1, no cost).
SELECT inventory_count_record_line(
  (SELECT id FROM inventory_count_lines WHERE count_session_id = (SELECT cs FROM fx) AND variant_id = (SELECT v1 FROM fx)),
  '{"counted_quantity": 7, "status": "counted"}'::jsonb, (SELECT branch FROM fx));
SELECT inventory_count_record_line(
  (SELECT id FROM inventory_count_lines WHERE count_session_id = (SELECT cs FROM fx) AND variant_id = (SELECT v2 FROM fx)),
  '{"counted_quantity": 4, "status": "counted"}'::jsonb, (SELECT branch FROM fx));
DO $$
DECLARE r jsonb;
BEGIN
  r := inventory_count_variance_value((SELECT cs FROM fx), (SELECT branch FROM fx));
  INSERT INTO test_log(line) SELECT ok(
    (r -> 'totals' -> 0 ->> 'surplus_value')::numeric = 20
    AND (r -> 'totals' -> 0 ->> 'shortage_value')::numeric = 0
    AND (r -> 'totals' -> 0 ->> 'net_value')::numeric = 20
    AND r -> 'totals' -> 0 ->> 'currency' = 'PLN'
    AND (r ->> 'lines_with_difference')::int = 2
    AND (r ->> 'lines_without_cost')::int = 1,
    'V1: value of the differences ' || r::text);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT fail('V1: ' || SQLERRM);
END $$;

-- P1
INSERT INTO test_log(line) SELECT ok(
  (SELECT l ->> 'productId' = (SELECT p1 FROM fx)::text
      AND l ->> 'imageUrl' = 'https://example.test/r157/one.jpg'
   FROM jsonb_array_elements(inventory_count_lines_json((SELECT cs FROM fx))) AS l
   WHERE l ->> 'variant_id' = (SELECT v1 FROM fx)::text),
  'P1: the line carries the product and its main photo');

RESET ROLE;

DO $$
BEGIN
  RAISE EXCEPTION 'PGTAP 157 (rolled back): not ok = %, total = %. Log: %',
    (SELECT count(*) FILTER (WHERE line NOT LIKE 'ok %') FROM test_log),
    (SELECT count(*) FROM test_log),
    (SELECT string_agg(split_part(line, E'\n', 1), ' | ' ORDER BY seq) FROM test_log);
END $$;

ROLLBACK;
