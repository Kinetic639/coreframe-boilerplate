-- ============================================================================
-- Inwentaryzacja: skan dowolnego kodu (2026-12-14)
--
-- inventory_count_resolve_code mówi, czym jest zeskanowany lub wpisany kod
-- w kontekście sesji:
--   * lokalizacja oddziału sesji (kod QR przypisany do lokalizacji albo kod
--     lokalizacji) → {kind: 'location', location_id, location_code};
--   * towar (SKU wariantu albo kod z inventory_product_identifiers: EAN, kod
--     producenta itd.) → {kind: 'variant', variants: [{variant_id, sku,
--     productName, unit_id, line_ids}]}, gdzie line_ids to pozycje tej sesji
--     z tym wariantem (puste = towar spoza listy, można go dodać jako
--     znaleziony);
--   * nic → {kind: 'unknown'}.
-- SECURITY INVOKER: widać tylko to, co użytkownik i tak może czytać.
--
-- Do ręcznego wgrania w edytorze SQL, po 20270129090000.
-- Test: supabase/tests/157_inventory_count_resolve_code_test.sql
-- ============================================================================

CREATE OR REPLACE FUNCTION public.inventory_count_resolve_code(
  p_count_session_id uuid,
  p_code text,
  p_branch_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $function$
DECLARE
  v_session public.inventory_count_sessions%ROWTYPE;
  v_code text := nullif(btrim(coalesce(p_code, '')), '');
  v_location_id uuid;
  v_location_code text;
  v_variants jsonb;
BEGIN
  SELECT * INTO v_session
  FROM public.inventory_count_sessions
  WHERE id = p_count_session_id
    AND (p_branch_id IS NULL OR branch_id = p_branch_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory count session not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_code IS NULL THEN
    RETURN jsonb_build_object('kind', 'unknown');
  END IF;

  -- A location label: its QR token, else its code.
  SELECT w.id, w.code INTO v_location_id, v_location_code
  FROM public.qr_codes q
  JOIN public.qr_assignments a
    ON a.qr_code_id = q.id AND a.revoked_at IS NULL AND a.target_type = 'warehouse.location'
  JOIN public.warehouse_locations w
    ON w.id = a.target_id
  WHERE q.token = v_code
    AND q.deleted_at IS NULL
    AND w.organization_id = v_session.organization_id
    AND w.branch_id = v_session.branch_id
    AND w.deleted_at IS NULL
  LIMIT 1;

  IF v_location_id IS NULL THEN
    SELECT w.id, w.code INTO v_location_id, v_location_code
    FROM public.warehouse_locations w
    WHERE w.organization_id = v_session.organization_id
      AND w.branch_id = v_session.branch_id
      AND w.deleted_at IS NULL
      AND lower(w.code) = lower(v_code)
    LIMIT 1;
  END IF;

  IF v_location_id IS NOT NULL THEN
    RETURN jsonb_build_object('kind', 'location', 'location_id', v_location_id, 'location_code', v_location_code);
  END IF;

  -- An item: its SKU, else one of its identifiers (EAN, manufacturer code…).
  -- An identifier set on the product stands for every variant of it.
  WITH matched AS (
    SELECT v.id
    FROM public.inventory_variants v
    WHERE v.organization_id = v_session.organization_id
      AND v.deleted_at IS NULL
      AND lower(v.sku) = lower(v_code)
    UNION
    SELECT coalesce(i.variant_id, v2.id)
    FROM public.inventory_product_identifiers i
    LEFT JOIN public.inventory_variants v2
      ON i.variant_id IS NULL AND v2.product_id = i.product_id AND v2.deleted_at IS NULL
    WHERE i.organization_id = v_session.organization_id
      AND i.deleted_at IS NULL
      AND i.identifier_value = v_code
  ),
  found AS (
    SELECT v.id, v.sku, coalesce(p.name, v.name) AS product_name, p.base_unit_id
    FROM matched m
    JOIN public.inventory_variants v ON v.id = m.id
    JOIN public.inventory_products p ON p.id = v.product_id
    WHERE m.id IS NOT NULL
    ORDER BY v.sku
    LIMIT 20
  )
  SELECT jsonb_agg(
    jsonb_build_object(
      'variant_id', f.id,
      'sku', f.sku,
      'productName', f.product_name,
      'unit_id', f.base_unit_id,
      'line_ids', coalesce((
        SELECT jsonb_agg(l.id ORDER BY l.sequence_no NULLS LAST, l.id)
        FROM public.inventory_count_lines l
        WHERE l.count_session_id = v_session.id AND l.variant_id = f.id
      ), '[]'::jsonb)
    )
    ORDER BY f.sku
  )
  INTO v_variants
  FROM found f;

  IF v_variants IS NOT NULL THEN
    RETURN jsonb_build_object('kind', 'variant', 'variants', v_variants);
  END IF;

  RETURN jsonb_build_object('kind', 'unknown');
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_count_resolve_code(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_count_resolve_code(uuid, text, uuid) TO authenticated, service_role;
