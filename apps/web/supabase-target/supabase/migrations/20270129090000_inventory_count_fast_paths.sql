-- ============================================================================
-- Inwentaryzacja: szybkie ścieżki (2026-12-14)
--
-- 1. inventory_count_lines_json: pozycje sesji z opisami (SKU, nazwa,
--    jednostka, lokalizacja) i znacznikiem „ruch po policzeniu” jednym
--    zapytaniem. Zwraca jeden dokument jsonb, więc limit 1000 wierszy
--    PostgREST go nie ucina.
-- 2. inventory_count_session_detail: sesja + wszystkie pozycje w jednym
--    wywołaniu (zamiast 6 zapytań i łączenia w TypeScript).
-- 3. inventory_count_record_line: zapis jednej pozycji (ilość, status, powód,
--    notatka) z kontrolą przejścia statusu, zwraca gotową pozycję z opisami,
--    więc klient podmienia ją w pamięci bez przeładowania sesji.
-- 4. inventory_count_bulk_approve_lines: hurtowe zatwierdzanie jednym
--    UPDATE; wymóg powodu czytany ze scope sesji, nie od klienta.
--
-- Wszystkie funkcje są SECURITY INVOKER: działają RLS, a triggery
-- (inventory_count_lines_book_snapshot, inventory_count_lines_guard_session,
-- audit.record_change) pilnują tego samego co dotąd.
--
-- Do ręcznego wgrania w edytorze SQL, po 20270128100000.
-- Test: supabase/tests/156_inventory_count_fast_paths_test.sql
-- ============================================================================

-- 1. Pozycje z opisami ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_count_lines_json(
  p_count_session_id uuid,
  p_line_ids uuid[] DEFAULT NULL::uuid[]
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT coalesce(
    jsonb_agg(
      to_jsonb(l) || jsonb_build_object(
        'sku', coalesce(v.sku, '—'),
        'productName', coalesce(p.name, v.name, '—'),
        'unitCode', coalesce(u.code, ''),
        'locationCode', coalesce(w.code, w.name, '—'),
        'locationName', coalesce(w.name, '—'),
        'movedAfterCount', coalesce(l.counted_at IS NOT NULL AND b.last_movement_at > l.counted_at, false)
      )
      ORDER BY l.sequence_no NULLS LAST, l.id
    ),
    '[]'::jsonb
  )
  FROM public.inventory_count_lines l
  LEFT JOIN public.inventory_variants v
    ON v.id = l.variant_id AND v.organization_id = l.organization_id
  LEFT JOIN public.inventory_products p
    ON p.id = v.product_id AND p.organization_id = l.organization_id
  LEFT JOIN public.inventory_units u
    ON u.id = l.unit_id
  LEFT JOIN public.warehouse_locations w
    ON w.id = l.location_id AND w.organization_id = l.organization_id
  LEFT JOIN public.inventory_balances b
    ON b.organization_id = l.organization_id AND b.branch_id = l.branch_id
   AND b.location_id = l.location_id AND b.variant_id = l.variant_id
   AND b.lot_id IS NOT DISTINCT FROM l.lot_id AND b.serial_id IS NOT DISTINCT FROM l.serial_id
  WHERE l.count_session_id = p_count_session_id
    AND (p_line_ids IS NULL OR l.id = ANY (p_line_ids));
$function$;

-- 2. Sesja z pozycjami ----------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_count_session_detail(
  p_count_session_id uuid,
  p_branch_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $function$
DECLARE
  v_session jsonb;
BEGIN
  SELECT to_jsonb(s) INTO v_session
  FROM public.inventory_count_sessions s
  WHERE s.id = p_count_session_id
    AND (p_branch_id IS NULL OR s.branch_id = p_branch_id);

  IF v_session IS NULL THEN
    RAISE EXCEPTION 'Inventory count session not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'session', v_session,
    'lines', public.inventory_count_lines_json(p_count_session_id)
  );
END;
$function$;

-- 3. Zapis jednej pozycji ---------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_count_line_transition_allowed(
  p_from text,
  p_to text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $function$
  -- Mirrors VALID_COUNT_LINE_TRANSITIONS in src/lib/warehouse/count-session-types.ts.
  SELECT CASE p_from
    WHEN 'pending' THEN p_to IN ('counted', 'skipped')
    WHEN 'counted' THEN p_to IN ('needs_recount', 'approved', 'counted')
    WHEN 'needs_recount' THEN p_to IN ('counted', 'skipped')
    WHEN 'skipped' THEN p_to IN ('counted')
    WHEN 'approved' THEN p_to IN ('counted')
    ELSE false
  END;
$function$;

CREATE OR REPLACE FUNCTION public.inventory_count_record_line(
  p_line_id uuid,
  p_patch jsonb,
  p_branch_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_line public.inventory_count_lines%ROWTYPE;
  v_status text;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'p_patch must be a JSON object' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_line
  FROM public.inventory_count_lines
  WHERE id = p_line_id
    AND (p_branch_id IS NULL OR branch_id = p_branch_id)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory count line not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.has_branch_permission(v_line.organization_id, v_line.branch_id, 'warehouse.audits.manage') THEN
    RAISE EXCEPTION 'Missing warehouse.audits.manage permission' USING ERRCODE = '42501';
  END IF;

  IF p_patch ? 'status' THEN
    v_status := p_patch ->> 'status';
    IF NOT public.inventory_count_line_transition_allowed(v_line.status, v_status) THEN
      RAISE EXCEPTION 'Cannot move a count line from "%" to "%"', v_line.status, v_status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- The closed-session check, the reason requirement, the book quantity at
  -- the moment of counting and counted_by / counted_at are kept by the
  -- triggers on inventory_count_lines.
  UPDATE public.inventory_count_lines
  SET counted_quantity = CASE WHEN p_patch ? 'counted_quantity'
                              THEN (p_patch ->> 'counted_quantity')::numeric
                              ELSE counted_quantity END,
      status = CASE WHEN p_patch ? 'status' THEN v_status ELSE status END,
      reason_code = CASE WHEN p_patch ? 'reason_code' THEN p_patch ->> 'reason_code' ELSE reason_code END,
      note = CASE WHEN p_patch ? 'note' THEN p_patch ->> 'note' ELSE note END
  WHERE id = p_line_id;

  RETURN public.inventory_count_lines_json(v_line.count_session_id, ARRAY[p_line_id]) -> 0;
END;
$function$;

-- 4. Hurtowe zatwierdzanie ---------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_count_bulk_approve_lines(
  p_line_ids uuid[],
  p_branch_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_session_ids uuid[];
  v_session public.inventory_count_sessions%ROWTYPE;
  v_require_reason boolean;
  v_approved uuid[];
  v_skipped uuid[];
BEGIN
  IF p_line_ids IS NULL OR cardinality(p_line_ids) = 0 THEN
    RETURN jsonb_build_object('approved_ids', '[]'::jsonb, 'skipped_ids', '[]'::jsonb);
  END IF;

  SELECT array_agg(DISTINCT count_session_id) INTO v_session_ids
  FROM public.inventory_count_lines
  WHERE id = ANY (p_line_ids)
    AND (p_branch_id IS NULL OR branch_id = p_branch_id);

  IF v_session_ids IS NULL THEN
    RETURN jsonb_build_object('approved_ids', '[]'::jsonb, 'skipped_ids', '[]'::jsonb);
  END IF;

  IF cardinality(v_session_ids) > 1 THEN
    RAISE EXCEPTION 'Bulk approving lines from multiple audit sessions is not allowed'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_session
  FROM public.inventory_count_sessions
  WHERE id = v_session_ids[1]
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory count session not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.has_branch_permission(v_session.organization_id, v_session.branch_id, 'warehouse.audits.manage') THEN
    RAISE EXCEPTION 'Missing warehouse.audits.manage permission' USING ERRCODE = '42501';
  END IF;

  IF v_session.status IN ('approved', 'cancelled') THEN
    RAISE EXCEPTION 'Inventory count session is % and can no longer be changed', v_session.status
      USING ERRCODE = '23514';
  END IF;

  v_require_reason := coalesce((v_session.scope ->> 'require_reason_for_variance')::boolean, true);

  WITH approved AS (
    UPDATE public.inventory_count_lines l
    SET status = 'approved'
    WHERE l.id = ANY (p_line_ids)
      AND l.count_session_id = v_session.id
      AND l.status = 'counted'
      AND (
        coalesce(l.variance_quantity, 0) = 0
        OR NOT v_require_reason
        OR nullif(btrim(coalesce(l.reason_code, '')), '') IS NOT NULL
      )
    RETURNING l.id
  )
  SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO v_approved FROM approved;

  SELECT coalesce(array_agg(l.id ORDER BY l.sequence_no, l.id), ARRAY[]::uuid[]) INTO v_skipped
  FROM public.inventory_count_lines l
  WHERE l.id = ANY (p_line_ids)
    AND l.count_session_id = v_session.id
    AND NOT (l.id = ANY (v_approved));

  RETURN jsonb_build_object(
    'count_session_id', v_session.id,
    'approved_ids', to_jsonb(v_approved),
    'skipped_ids', to_jsonb(v_skipped)
  );
END;
$function$;

-- 5. Uprawnienia ------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.inventory_count_lines_json(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_count_lines_json(uuid, uuid[]) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.inventory_count_session_detail(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_count_session_detail(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.inventory_count_line_transition_allowed(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_count_line_transition_allowed(text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.inventory_count_record_line(uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_count_record_line(uuid, jsonb, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.inventory_count_bulk_approve_lines(uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_count_bulk_approve_lines(uuid[], uuid) TO authenticated, service_role;
