-- ============================================================================
-- PW / RW ogólne: przychód i rozchód wewnętrzny (movements 501 / 291)
-- Etap 2 analizy ruchów magazynowych
-- ============================================================================
-- Parts come in or go out of the branch without a supplier, a customer or a
-- repair order: own use, a sample, parts found in the shop, a part made in
-- the shop. Until now the only way was a stock count (402/401), which hides
-- the reason. Two manual document types:
-- * RW ogólne: movement 291 on the existing document type RW (category
--   issue), one effect: the source location's on_hand decreases. Numbered
--   RW(magazyn)/nr/rr/jednostka (the WU prefix stays only for 261, which
--   keeps its own rule that every RW 261 names a repair order);
-- * PW: new document type PW (category receipt), movement 501, one effect:
--   the destination location's on_hand increases. Numbered
--   PW(magazyn)/nr/rr/jednostka.
-- Both are posted by the generic engine, so D >= 0, the magazyn check,
-- numbering and storno (KOR) work as for every other document. In the
-- editor the note is required (the purpose of the document); sender and
-- recipient are free (a person, a department), no CRM party is required.
-- Every existing organization gets the types now; a new organization gets
-- them with its PZ type (trigger below). Additive: nothing is changed or
-- removed.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.inventory_ensure_internal_receipt_issue_types_internal(p_organization_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_rw_doc uuid;
  v_pw_doc uuid;
  v_291 uuid;
  v_501 uuid;
BEGIN
  INSERT INTO public.inventory_document_types (
    organization_id, code, name, name_pl, name_en, category, numbering_template, is_system
  ) VALUES
    (p_organization_id, 'RW', 'Internal Issue', 'Rozchód Wewnętrzny',
     'Internal Issue', 'issue', 'RW/{year}/{seq:6}', true),
    (p_organization_id, 'PW', 'Internal Receipt', 'Przychód Wewnętrzny',
     'Internal Receipt', 'receipt', 'PW/{year}/{seq:6}', true)
  ON CONFLICT (organization_id, code) WHERE deleted_at IS NULL DO NOTHING;

  SELECT id INTO v_rw_doc FROM public.inventory_document_types
  WHERE organization_id = p_organization_id AND code = 'RW' AND deleted_at IS NULL;
  SELECT id INTO v_pw_doc FROM public.inventory_document_types
  WHERE organization_id = p_organization_id AND code = 'PW' AND deleted_at IS NULL;

  INSERT INTO public.inventory_movement_types (
    organization_id, code, document_type_id, name, name_pl, name_en, category,
    requires_source_location, requires_destination_location, cost_impact, is_system,
    allows_manual_entry
  ) VALUES
    (p_organization_id, '291', v_rw_doc, 'Internal Issue (RW)',
     'Rozchód wewnętrzny (RW)', 'Internal Issue (RW)', 'issue',
     true, false, 'decrease', true, true),
    (p_organization_id, '501', v_pw_doc, 'Internal Receipt (PW)',
     'Przychód wewnętrzny (PW)', 'Internal Receipt (PW)', 'receipt',
     false, true, 'increase', true, true)
  ON CONFLICT (organization_id, code) WHERE deleted_at IS NULL DO NOTHING;

  SELECT id INTO v_291 FROM public.inventory_movement_types
  WHERE organization_id = p_organization_id AND code = '291' AND deleted_at IS NULL;
  SELECT id INTO v_501 FROM public.inventory_movement_types
  WHERE organization_id = p_organization_id AND code = '501' AND deleted_at IS NULL;

  INSERT INTO public.inventory_movement_type_effects (
    movement_type_id, effect_order, target, balance_field, direction, is_required, description
  ) VALUES
    (v_291, 1, 'source', 'on_hand', 'decrease', true, 'RW: the parts leave the branch for internal use'),
    (v_501, 1, 'destination', 'on_hand', 'increase', true, 'PW: the parts come into the branch from inside')
  ON CONFLICT (movement_type_id, effect_order) DO NOTHING;

  -- Field definitions first (a no-op where they exist), then the policies.
  PERFORM public.inventory_seed_movement_field_policies(p_organization_id);

  INSERT INTO public.inventory_movement_type_field_policies (
    organization_id, movement_type_id, movement_type_code, field_definition_id,
    field_key, policy, default_strategy, validation, display_order
  )
  SELECT p_organization_id, t.type_id, t.code, fd.id, seed.field_key,
         CASE
           WHEN t.code = '291' AND seed.field_key IN ('header.sender_name', 'header.sender_details') THEN 'required'
           WHEN t.code = '501' AND seed.field_key IN ('header.recipient_name', 'header.recipient_details') THEN 'required'
           WHEN t.code = '291' AND seed.field_key = 'line.source_location_id' THEN 'required'
           WHEN t.code = '291' AND seed.field_key = 'line.destination_location_id' THEN 'forbidden'
           WHEN t.code = '501' AND seed.field_key = 'line.destination_location_id' THEN 'required'
           WHEN t.code = '501' AND seed.field_key = 'line.source_location_id' THEN 'forbidden'
           ELSE seed.policy
         END,
         seed.default_strategy, seed.validation, seed.display_order
  FROM (VALUES ('291', v_291), ('501', v_501)) AS t(code, type_id)
  CROSS JOIN (
    VALUES
      ('header.document_date', 'optional', 'none', '{}'::jsonb, 1),
      ('header.external_reference', 'optional', 'none', '{"maxLength": 200}'::jsonb, 2),
      ('header.note', 'required', 'none', '{"maxLength": 2000}'::jsonb, 3),
      ('header.operation_date', 'optional', 'current_date', '{}'::jsonb, 4),
      ('header.reason_id', 'optional', 'none', '{}'::jsonb, 5),
      ('header.recipient_details', 'optional', 'none', '{}'::jsonb, 6),
      ('header.recipient_name', 'optional', 'none', '{}'::jsonb, 7),
      ('header.reference_id', 'system', 'none', '{}'::jsonb, 8),
      ('header.reference_type', 'system', 'none', '{}'::jsonb, 9),
      ('header.sender_details', 'optional', 'none', '{}'::jsonb, 10),
      ('header.sender_name', 'optional', 'none', '{}'::jsonb, 11),
      ('line.currency', 'optional', 'none', '{}'::jsonb, 12),
      ('line.destination_location_id', 'optional', 'none', '{}'::jsonb, 13),
      ('line.lot_id', 'optional', 'none', '{}'::jsonb, 14),
      ('line.note', 'optional', 'none', '{"maxLength": 500}'::jsonb, 15),
      ('line.quantity', 'required', 'none', '{"positive": true}'::jsonb, 16),
      ('line.serial_id', 'optional', 'none', '{}'::jsonb, 17),
      ('line.source_location_id', 'optional', 'none', '{}'::jsonb, 18),
      ('line.total_cost', 'optional', 'none', '{}'::jsonb, 19),
      ('line.unit_cost', 'optional', 'none', '{}'::jsonb, 20),
      ('line.unit_id', 'required', 'none', '{}'::jsonb, 21),
      ('line.variant_id', 'required', 'none', '{}'::jsonb, 22)
  ) AS seed(field_key, policy, default_strategy, validation, display_order)
  JOIN public.inventory_movement_field_definitions fd
    ON fd.organization_id = p_organization_id
   AND fd.field_key = seed.field_key
   AND fd.deleted_at IS NULL
  ON CONFLICT (organization_id, movement_type_id, field_key) WHERE deleted_at IS NULL DO NOTHING;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_ensure_internal_receipt_issue_types_internal(uuid) FROM PUBLIC, anon, authenticated;

-- Every existing organization.
DO $do$
DECLARE
  v_org uuid;
BEGIN
  FOR v_org IN SELECT id FROM public.organizations LOOP
    PERFORM public.inventory_ensure_internal_receipt_issue_types_internal(v_org);
  END LOOP;
END
$do$;

-- A new organization: PW / RW come with its PZ type, next to WZ.
CREATE OR REPLACE FUNCTION public.inventory_movement_types_seed_field_policies()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.organization_id IS NOT NULL AND NEW.code IN ('101', '311', '801') THEN
    PERFORM public.inventory_seed_movement_field_policies(NEW.organization_id);
  END IF;
  IF NEW.organization_id IS NOT NULL AND NEW.code = '101' THEN
    PERFORM public.inventory_ensure_external_issue_type_internal(NEW.organization_id);
    PERFORM public.inventory_ensure_internal_receipt_issue_types_internal(NEW.organization_id);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.inventory_movement_types_seed_field_policies() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_movement_types_seed_field_policies() FROM anon;
REVOKE ALL ON FUNCTION public.inventory_movement_types_seed_field_policies() FROM authenticated;
