-- Suppliers come only from CRM counterparties (decided 29 Nov 2026).
--
-- Some organizations kept the supplier in a product text field named
-- "dostawca". This migration turns every distinct value of that field into a
-- CRM counterparty with the supplier role (or reuses a counterparty with the
-- same name), links it to the product as the primary supplier in
-- warehouse_item_suppliers, and archives the text field. The values stay in
-- inventory_custom_field_values, so nothing is lost.
--
-- Products that already have a primary supplier keep it; the text value is
-- then added as a non-primary supplier.

DO $migration$
DECLARE
  v_row record;
  v_party_id uuid;
  v_number integer;
BEGIN
  FOR v_row IN
    SELECT
      f.organization_id,
      btrim(v.value_text) AS supplier_name,
      (array_agg(coalesce(v.created_by, f.created_by) ORDER BY v.created_at)
        FILTER (WHERE coalesce(v.created_by, f.created_by) IS NOT NULL))[1] AS actor_id
    FROM public.inventory_custom_fields f
    JOIN public.inventory_custom_field_values v ON v.field_id = f.id
    WHERE f.deleted_at IS NULL
      AND f.field_type = 'text'
      AND lower(btrim(f.name)) = 'dostawca'
      AND nullif(btrim(v.value_text), '') IS NOT NULL
    GROUP BY f.organization_id, btrim(v.value_text)
  LOOP
    IF v_row.actor_id IS NULL THEN
      RAISE NOTICE 'Skipping supplier % in %: no author to record', v_row.supplier_name, v_row.organization_id;
      CONTINUE;
    END IF;

    SELECT p.id INTO v_party_id
    FROM public.crm_parties p
    WHERE p.organization_id = v_row.organization_id
      AND p.deleted_at IS NULL
      AND lower(btrim(p.display_name)) = lower(v_row.supplier_name)
    ORDER BY p.counterparty_number
    LIMIT 1;

    IF v_party_id IS NULL THEN
      v_party_id := gen_random_uuid();

      INSERT INTO public.organization_entity_number_sequences (organization_id, next_value)
      VALUES (v_row.organization_id, 1)
      ON CONFLICT (organization_id) DO NOTHING;

      SELECT greatest(
        s.next_value,
        coalesce((SELECT max(n.number) + 1 FROM public.organization_entity_numbers n
                  WHERE n.organization_id = v_row.organization_id), 1)
      )
      INTO v_number
      FROM public.organization_entity_number_sequences s
      WHERE s.organization_id = v_row.organization_id
      FOR UPDATE;

      -- crm_parties_sync_entity_number records the number and moves the sequence.
      INSERT INTO public.crm_parties (
        id, organization_id, counterparty_number, party_kind, display_name,
        status, notes, created_by, updated_by
      )
      VALUES (
        v_party_id, v_row.organization_id, v_number, 'organization', left(v_row.supplier_name, 200),
        'active', 'Utworzony z pola „dostawca” produktów.', v_row.actor_id, v_row.actor_id
      );
    END IF;

    INSERT INTO public.crm_party_roles (organization_id, party_id, role)
    SELECT v_row.organization_id, v_party_id, 'supplier'
    WHERE NOT EXISTS (
      SELECT 1 FROM public.crm_party_roles r
      WHERE r.party_id = v_party_id AND r.role = 'supplier'
    );

    INSERT INTO public.warehouse_item_suppliers (organization_id, item_id, party_id, is_primary, created_by)
    SELECT DISTINCT ON (v.product_id)
      v_row.organization_id,
      v.product_id,
      v_party_id,
      NOT EXISTS (
        SELECT 1 FROM public.warehouse_item_suppliers s
        WHERE s.item_id = v.product_id AND s.is_primary AND s.deleted_at IS NULL
      ),
      v_row.actor_id
    FROM public.inventory_custom_field_values v
    JOIN public.inventory_custom_fields f ON f.id = v.field_id
    JOIN public.inventory_products p
      ON p.id = v.product_id AND p.organization_id = v_row.organization_id AND p.deleted_at IS NULL
    WHERE f.organization_id = v_row.organization_id
      AND f.deleted_at IS NULL
      AND f.field_type = 'text'
      AND lower(btrim(f.name)) = 'dostawca'
      AND v.product_id IS NOT NULL
      AND btrim(v.value_text) = v_row.supplier_name
    ORDER BY v.product_id, v.created_at
    ON CONFLICT (item_id, party_id) DO NOTHING;
  END LOOP;

  UPDATE public.inventory_custom_fields
  SET deleted_at = now(), updated_at = now()
  WHERE deleted_at IS NULL
    AND field_type = 'text'
    AND lower(btrim(name)) = 'dostawca';
END;
$migration$;
