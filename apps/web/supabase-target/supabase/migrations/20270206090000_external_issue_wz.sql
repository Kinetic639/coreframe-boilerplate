-- ============================================================================
-- WZ: wydanie zewnętrzne (movement 201), etap 2 analizy ruchów magazynowych
-- ============================================================================
-- Decision 2026-12-16: WZ is issued in Ambra (an import from AutoStacja can
-- post the same type later). Parts leave the branch to a customer chosen
-- from the CRM:
-- * document type WZ (category issue), movement type 201, one effect: the
--   source location's on_hand decreases. Posted by the generic engine
--   (inventory_create_draft / inventory_finalize_posting), so D >= 0, the
--   magazyn check, numbering WZ(magazyn)/nr/rr/jednostka and storno (KOR)
--   work as for every other document;
-- * entered in the movement editor: field policies as for an issue to
--   another party (sender = this branch, recipient required, source
--   location required, no destination). The app requires the recipient to
--   be a CRM party (movement-counterparty.ts);
-- * every existing organization gets the types now; a new organization
--   gets them with its PZ type (trigger below).
-- Additive: no existing row is changed or removed.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.inventory_ensure_external_issue_type_internal(p_organization_id uuid)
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
    p_organization_id, 'WZ', 'External Issue', 'Wydanie Zewnętrzne',
    'External Issue', 'issue', 'WZ/{year}/{seq:6}', true
  )
  ON CONFLICT (organization_id, code) WHERE deleted_at IS NULL DO NOTHING;

  SELECT id INTO v_doc_id FROM public.inventory_document_types
  WHERE organization_id = p_organization_id AND code = 'WZ' AND deleted_at IS NULL;

  INSERT INTO public.inventory_movement_types (
    organization_id, code, document_type_id, name, name_pl, name_en, category,
    requires_source_location, requires_destination_location, cost_impact, is_system,
    allows_manual_entry
  ) VALUES (
    p_organization_id, '201', v_doc_id, 'External Issue to Customer (WZ)',
    'Wydanie zewnętrzne do klienta (WZ)', 'External Issue to Customer (WZ)', 'issue',
    true, false, 'decrease', true, true
  )
  ON CONFLICT (organization_id, code) WHERE deleted_at IS NULL DO NOTHING;

  SELECT id INTO v_type_id FROM public.inventory_movement_types
  WHERE organization_id = p_organization_id AND code = '201' AND deleted_at IS NULL;

  INSERT INTO public.inventory_movement_type_effects (
    movement_type_id, effect_order, target, balance_field, direction, is_required, description
  ) VALUES (
    v_type_id, 1, 'source', 'on_hand', 'decrease', true, 'WZ: the parts leave the branch to the customer'
  )
  ON CONFLICT (movement_type_id, effect_order) DO NOTHING;

  -- Field definitions first (a no-op where they exist), then 201's policies.
  PERFORM public.inventory_seed_movement_field_policies(p_organization_id);

  INSERT INTO public.inventory_movement_type_field_policies (
    organization_id, movement_type_id, movement_type_code, field_definition_id,
    field_key, policy, default_strategy, validation, display_order
  )
  SELECT p_organization_id, v_type_id, '201', fd.id, seed.field_key,
         seed.policy, seed.default_strategy, seed.validation, seed.display_order
  FROM (
    VALUES
      ('header.document_date', 'optional', 'none', '{}'::jsonb, 1),
      ('header.external_reference', 'optional', 'none', '{"maxLength": 200}'::jsonb, 2),
      ('header.note', 'optional', 'none', '{"maxLength": 2000}'::jsonb, 3),
      ('header.operation_date', 'optional', 'current_date', '{}'::jsonb, 4),
      ('header.reason_id', 'optional', 'none', '{}'::jsonb, 5),
      ('header.recipient_details', 'required', 'none', '{}'::jsonb, 6),
      ('header.recipient_name', 'required', 'none', '{}'::jsonb, 7),
      ('header.reference_id', 'system', 'none', '{}'::jsonb, 8),
      ('header.reference_type', 'system', 'none', '{}'::jsonb, 9),
      ('header.sender_details', 'required', 'none', '{}'::jsonb, 10),
      ('header.sender_name', 'required', 'none', '{}'::jsonb, 11),
      ('line.currency', 'optional', 'none', '{}'::jsonb, 12),
      ('line.destination_location_id', 'forbidden', 'none', '{}'::jsonb, 13),
      ('line.lot_id', 'optional', 'none', '{}'::jsonb, 14),
      ('line.note', 'optional', 'none', '{"maxLength": 500}'::jsonb, 15),
      ('line.quantity', 'required', 'none', '{"positive": true}'::jsonb, 16),
      ('line.serial_id', 'optional', 'none', '{}'::jsonb, 17),
      ('line.source_location_id', 'required', 'none', '{}'::jsonb, 18),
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

  RETURN v_type_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_ensure_external_issue_type_internal(uuid) FROM PUBLIC, anon, authenticated;

-- Every existing organization.
DO $do$
DECLARE
  v_org uuid;
BEGIN
  FOR v_org IN SELECT id FROM public.organizations LOOP
    PERFORM public.inventory_ensure_external_issue_type_internal(v_org);
  END LOOP;
END
$do$;

-- A new organization: WZ comes with its PZ type, next to the field policies.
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
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.inventory_movement_types_seed_field_policies() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_movement_types_seed_field_policies() FROM anon;
REVOKE ALL ON FUNCTION public.inventory_movement_types_seed_field_policies() FROM authenticated;
