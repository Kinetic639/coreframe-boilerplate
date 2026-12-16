-- ============================================================================
-- KWZ: korekta WZ / zwrot od klienta (movement 202), etap 2 analizy ruchów
-- ============================================================================
-- A customer returns parts issued on a WZ, or the WZ issued too many: a
-- KWZ document linked to the WZ takes them back, line by line, never more
-- than the WZ line issued minus earlier KWZs. The WZ itself stays
-- untouched (as KPZ does for a PZ):
-- * document type KWZ, movement type 202 (not entered by hand), one effect:
--   on_hand at the destination increases. The parts come back to the
--   shelf and the magazyn the WZ line took them from;
-- * inventory_post_issue_correction(actor, org, branch, wz, lines, reason)
--   posts it through the generic engine and records each line in
--   inventory_movement_correction_lines;
-- * a storno of a document that has posted corrections is refused: it
--   would undo the full quantity a second time (a WZ would put the
--   returned parts back twice). Correct it further instead.
-- Additive: no existing row is changed or removed.
-- ============================================================================

-- 1. Catalog --------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_ensure_issue_correction_type_internal(p_organization_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_doc_id uuid;
  v_type_id uuid;
BEGIN
  INSERT INTO public.inventory_document_types (
    organization_id, code, name, name_pl, name_en, category, numbering_template, is_system
  ) VALUES (
    p_organization_id, 'KWZ', 'External Issue Correction', 'Korekta wydania zewnętrznego',
    'External Issue Correction', 'adjustment', 'KWZ/{year}/{seq:6}', true
  )
  ON CONFLICT (organization_id, code) WHERE deleted_at IS NULL DO NOTHING;

  SELECT id INTO v_doc_id FROM public.inventory_document_types
  WHERE organization_id = p_organization_id AND code = 'KWZ' AND deleted_at IS NULL;

  INSERT INTO public.inventory_movement_types (
    organization_id, code, document_type_id, name, name_pl, name_en, category,
    requires_source_location, requires_destination_location, cost_impact, is_system,
    allows_manual_entry
  ) VALUES (
    p_organization_id, '202', v_doc_id, 'External Issue Correction / Customer Return (KWZ)',
    'Korekta WZ / zwrot od klienta (KWZ)', 'External Issue Correction / Customer Return (KWZ)',
    'adjustment', false, true, 'increase', true, false
  )
  ON CONFLICT (organization_id, code) WHERE deleted_at IS NULL DO NOTHING;

  SELECT id INTO v_type_id FROM public.inventory_movement_types
  WHERE organization_id = p_organization_id AND code = '202' AND deleted_at IS NULL;

  INSERT INTO public.inventory_movement_type_effects (
    movement_type_id, effect_order, target, balance_field, direction, is_required, description
  ) VALUES (
    v_type_id, 1, 'destination', 'on_hand', 'increase', true,
    'KWZ: parts issued on a WZ come back to the shelf they left'
  )
  ON CONFLICT (movement_type_id, effect_order) DO NOTHING;

  RETURN v_type_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_ensure_issue_correction_type_internal(uuid) FROM PUBLIC, anon, authenticated;

DO $do$
DECLARE
  v_org uuid;
BEGIN
  FOR v_org IN SELECT id FROM public.organizations LOOP
    PERFORM public.inventory_ensure_issue_correction_type_internal(v_org);
  END LOOP;
END
$do$;

-- 2. Posting a KWZ ----------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_post_issue_correction(
  p_actor_user_id uuid,
  p_organization_id uuid,
  p_branch_id uuid,
  p_movement_id uuid,
  p_lines jsonb,
  p_reason text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_wz record;
  v_line jsonb;
  v_ml record;
  v_qty numeric;
  v_done numeric;
  v_remaining numeric;
  v_engine_lines jsonb := '[]'::jsonb;
  v_meta jsonb := '[]'::jsonb;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_draft jsonb;
  v_movement_id uuid;
  v_posted jsonb;
  v_ml_ids uuid[];
  v_i integer;
BEGIN
  IF p_actor_user_id IS NULL OR p_actor_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'p_actor_user_id must match the authenticated caller' USING ERRCODE = '28000';
  END IF;

  IF NOT public.has_branch_permission(p_organization_id, p_branch_id, 'warehouse.inventory.operate') THEN
    RAISE EXCEPTION 'Missing warehouse.inventory.operate permission' USING ERRCODE = '42501';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'A correction reason is required' USING ERRCODE = '22023';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'At least one line is required' USING ERRCODE = '22023';
  END IF;

  SELECT id, document_number, status, movement_type_code, recipient_name INTO v_wz
  FROM public.inventory_movement_headers
  WHERE id = p_movement_id AND organization_id = p_organization_id AND branch_id = p_branch_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Issue not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_wz.movement_type_code <> '201' OR v_wz.status <> 'posted' THEN
    RAISE EXCEPTION 'Only a posted WZ can be corrected' USING ERRCODE = '55000';
  END IF;

  PERFORM public.inventory_ensure_issue_correction_type_internal(p_organization_id);
  PERFORM set_config('ambra.inventory_movement_engine', 'on', true);

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_qty := NULLIF(v_line->>'quantity', '')::numeric;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      CONTINUE;
    END IF;

    SELECT id, variant_id, unit_id, quantity, source_location_id, warehouse_id INTO v_ml
    FROM public.inventory_movement_lines
    WHERE id = NULLIF(v_line->>'original_line_id', '')::uuid
      AND movement_id = p_movement_id AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Line does not belong to this WZ' USING ERRCODE = '22023';
    END IF;

    IF v_ml.id = ANY (v_seen) THEN
      RAISE EXCEPTION 'A WZ line may appear only once per correction' USING ERRCODE = '22023';
    END IF;
    v_seen := array_append(v_seen, v_ml.id);

    SELECT COALESCE(SUM(c.quantity), 0) INTO v_done
    FROM public.inventory_movement_correction_lines c
    JOIN public.inventory_movement_headers h ON h.id = c.correction_movement_id
    WHERE c.original_line_id = v_ml.id AND h.status = 'posted';

    v_remaining := v_ml.quantity - v_done;
    IF v_qty > v_remaining THEN
      RAISE EXCEPTION 'Only % left to correct on this line', v_remaining USING ERRCODE = '22023';
    END IF;

    v_engine_lines := v_engine_lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'variant_id', v_ml.variant_id,
      'unit_id', v_ml.unit_id,
      'quantity', v_qty,
      'destination_location_id', v_ml.source_location_id,
      'warehouse_id', v_ml.warehouse_id)));
    v_meta := v_meta || jsonb_build_array(jsonb_build_object(
      'original_line_id', v_ml.id, 'quantity', v_qty));
  END LOOP;

  IF jsonb_array_length(v_meta) = 0 THEN
    RAISE EXCEPTION 'At least one line with a positive quantity is required' USING ERRCODE = '22023';
  END IF;

  v_draft := public.inventory_create_draft(
    p_organization_id, p_branch_id, '202', v_engine_lines,
    NULL, NULL, v_wz.recipient_name, v_wz.document_number, trim(p_reason), NULL, p_actor_user_id);
  v_movement_id := (v_draft->>'movement_id')::uuid;

  UPDATE public.inventory_movement_headers
  SET reference_type = 'movement_correction', reference_id = v_wz.id::text
  WHERE id = v_movement_id;

  SELECT array_agg(id ORDER BY line_number) INTO v_ml_ids
  FROM public.inventory_movement_lines WHERE movement_id = v_movement_id;

  v_posted := public.inventory_finalize_posting(v_movement_id, p_actor_user_id);

  FOR v_i IN 1..jsonb_array_length(v_meta)
  LOOP
    INSERT INTO public.inventory_movement_correction_lines (
      organization_id, branch_id, correction_movement_id, correction_line_id,
      original_movement_id, original_line_id, quantity
    ) VALUES (
      p_organization_id, p_branch_id, v_movement_id, v_ml_ids[v_i],
      v_wz.id, (v_meta->(v_i - 1)->>'original_line_id')::uuid, (v_meta->(v_i - 1)->>'quantity')::numeric
    );
  END LOOP;

  RETURN jsonb_build_object(
    'movement_id', v_movement_id,
    'document_number', v_posted->>'document_number',
    'line_count', jsonb_array_length(v_meta),
    'original_movement_id', v_wz.id);
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_post_issue_correction(uuid, uuid, uuid, uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_post_issue_correction(uuid, uuid, uuid, uuid, jsonb, text) TO authenticated;

-- 3. No storno of a corrected document --------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_reversal_refuses_corrected()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.original_movement_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.inventory_movement_correction_lines c
    JOIN public.inventory_movement_headers h ON h.id = c.correction_movement_id
    WHERE c.original_movement_id = NEW.original_movement_id AND h.status = 'posted'
  ) THEN
    RAISE EXCEPTION 'This document has posted corrections: correct it further instead of reversing it'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_reversal_refuses_corrected() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS inventory_reversal_refuses_corrected ON public.inventory_movement_headers;
CREATE TRIGGER inventory_reversal_refuses_corrected
  BEFORE INSERT ON public.inventory_movement_headers
  FOR EACH ROW
  WHEN (NEW.original_movement_id IS NOT NULL)
  EXECUTE FUNCTION public.inventory_reversal_refuses_corrected();
