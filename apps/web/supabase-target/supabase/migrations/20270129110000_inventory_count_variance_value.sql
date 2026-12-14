-- ============================================================================
-- Inwentaryzacja: wartość różnic przed zatwierdzeniem (2026-12-14)
--
-- inventory_count_variance_value sumuje wartość nadwyżek i niedoborów
-- policzonych pozycji sesji (różnica × średni koszt wariantu w oddziale,
-- inventory_variant_costs), osobno dla każdej waluty, i podaje, ile pozycji
-- z różnicą nie ma kosztu. SECURITY INVOKER: kto nie może czytać kosztów
-- (RLS inventory_variant_costs), widzi tylko liczbę pozycji bez kosztu.
--
-- Do ręcznego wgrania w edytorze SQL, po 20270129100000.
-- Test: supabase/tests/157_inventory_count_resolve_code_test.sql
-- ============================================================================

CREATE OR REPLACE FUNCTION public.inventory_count_variance_value(
  p_count_session_id uuid,
  p_branch_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $function$
DECLARE
  v_session_id uuid;
  v_totals jsonb;
  v_without_cost integer;
  v_with_difference integer;
BEGIN
  SELECT s.id INTO v_session_id
  FROM public.inventory_count_sessions s
  WHERE s.id = p_count_session_id
    AND (p_branch_id IS NULL OR s.branch_id = p_branch_id);

  IF v_session_id IS NULL THEN
    RAISE EXCEPTION 'Inventory count session not found' USING ERRCODE = 'P0002';
  END IF;

  WITH diffs AS (
    SELECT l.variance_quantity AS qty,
           nullif(c.average_unit_cost, 0) AS unit_cost,
           c.currency
    FROM public.inventory_count_lines l
    LEFT JOIN public.inventory_variant_costs c
      ON c.organization_id = l.organization_id
     AND c.branch_id = l.branch_id
     AND c.variant_id = l.variant_id
    WHERE l.count_session_id = v_session_id
      AND l.status IN ('counted', 'approved')
      AND coalesce(l.variance_quantity, 0) <> 0
  ),
  per_currency AS (
    SELECT currency,
           round(sum(CASE WHEN qty > 0 THEN qty * unit_cost ELSE 0 END), 2) AS surplus_value,
           round(sum(CASE WHEN qty < 0 THEN qty * unit_cost ELSE 0 END), 2) AS shortage_value
    FROM diffs
    WHERE unit_cost IS NOT NULL
    GROUP BY currency
  )
  SELECT
    coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'currency', currency,
        'surplus_value', surplus_value,
        'shortage_value', shortage_value,
        'net_value', surplus_value + shortage_value
      ) ORDER BY currency)
      FROM per_currency
    ), '[]'::jsonb),
    (SELECT count(*) FROM diffs WHERE unit_cost IS NULL),
    (SELECT count(*) FROM diffs)
  INTO v_totals, v_without_cost, v_with_difference;

  RETURN jsonb_build_object(
    'totals', v_totals,
    'lines_with_difference', v_with_difference,
    'lines_without_cost', v_without_cost
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_count_variance_value(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_count_variance_value(uuid, uuid) TO authenticated, service_role;
