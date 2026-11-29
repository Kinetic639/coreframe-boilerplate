-- Quick import (svwms matcher → PZ) creates the parts the catalog does not know
-- yet. It used to call inventory_create_enhanced_product once per part, with a
-- separate SKU check before each call: 2+ round trips per part, up to 200 parts
-- in one server action, and no transaction across the batch (a failure in the
-- middle left the earlier parts created while the client saw only the error).
--
-- inventory_create_import_products creates the whole batch in one call and one
-- transaction. A SKU that already exists (same fingerprint, e.g. created a
-- moment ago by someone else importing the same delivery) returns the existing
-- variant instead of failing, so the import can always continue.

CREATE OR REPLACE FUNCTION public.inventory_create_import_products(
  p_organization_id uuid,
  p_products jsonb,
  p_actor_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_item jsonb;
  v_key text;
  v_sku text;
  v_name text;
  v_unit_id uuid;
  v_fingerprint text;
  v_existing record;
  v_created jsonb;
  v_result jsonb := '[]'::jsonb;
BEGIN
  IF p_actor_user_id IS NULL OR p_actor_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'p_actor_user_id must match the authenticated caller' USING ERRCODE = '28000';
  END IF;

  IF NOT public.has_permission(p_organization_id, 'warehouse.products.manage') THEN
    RAISE EXCEPTION 'Missing warehouse.products.manage permission';
  END IF;

  IF jsonb_typeof(coalesce(p_products, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Products must be an array';
  END IF;

  IF jsonb_array_length(p_products) > 500 THEN
    RAISE EXCEPTION 'At most 500 products per call';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_products)
  LOOP
    v_key := v_item ->> 'key';
    v_sku := left(trim(coalesce(v_item ->> 'sku', '')), 100);
    v_name := left(trim(coalesce(v_item ->> 'name', '')), 200);
    v_unit_id := nullif(v_item ->> 'unit_id', '')::uuid;
    v_fingerprint := public.inventory_sku_fingerprint(v_sku);

    IF v_key IS NULL OR v_fingerprint IS NULL OR v_fingerprint = '' THEN
      RAISE EXCEPTION 'Each product needs a key and a SKU';
    END IF;
    IF v_unit_id IS NULL THEN
      RAISE EXCEPTION 'Unit is required for %', v_sku;
    END IF;
    IF v_name = '' THEN
      v_name := v_sku;
    END IF;

    -- Two imports of the same part wait for each other here instead of
    -- colliding on the unique SKU index.
    PERFORM pg_advisory_xact_lock(
      hashtextextended(p_organization_id::text || ':sku:' || v_fingerprint, 0)
    );

    SELECT v.id AS variant_id, v.sku, p.id AS product_id, p.name AS product_name,
           p.base_unit_id AS unit_id
    INTO v_existing
    FROM public.inventory_variants v
    JOIN public.inventory_products p
      ON p.id = v.product_id AND p.organization_id = v.organization_id
    WHERE v.organization_id = p_organization_id
      AND v.deleted_at IS NULL
      AND p.deleted_at IS NULL
      AND public.inventory_sku_fingerprint(v.sku) = v_fingerprint
    LIMIT 1;

    IF FOUND THEN
      v_result := v_result || jsonb_build_array(jsonb_build_object(
        'key', v_key,
        'product_id', v_existing.product_id,
        'variant_id', v_existing.variant_id,
        'sku', v_existing.sku,
        'product_name', v_existing.product_name,
        'unit_id', v_existing.unit_id,
        'existing', true
      ));
      CONTINUE;
    END IF;

    v_created := public.inventory_create_product_with_default_variant(
      p_organization_id,
      v_name,
      'stocked',
      v_unit_id,
      v_sku,
      NULL,
      p_actor_user_id
    );

    -- Same as inventory_create_enhanced_product with a single variant: the
    -- default variant carries the product name.
    UPDATE public.inventory_variants
    SET name = v_name,
        updated_by = p_actor_user_id
    WHERE id = (v_created ->> 'variant_id')::uuid
      AND organization_id = p_organization_id;

    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'key', v_key,
      'product_id', v_created ->> 'product_id',
      'variant_id', v_created ->> 'variant_id',
      'sku', v_created ->> 'sku',
      'product_name', v_name,
      'unit_id', v_unit_id,
      'existing', false
    ));
  END LOOP;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_create_import_products(uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_create_import_products(uuid, jsonb, uuid) TO authenticated, service_role;
