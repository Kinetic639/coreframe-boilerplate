-- One part, many codes. A supplier renames a part (5E3845011A -> 5E3845011ANVB),
-- the OE number differs from the supplier's code, an old label is still on the
-- shelf: all of these are the same goods and belong on one product card.
--
-- inventory_variant_codes holds a variant's other codes. Every code, the main
-- SKU and the other codes alike, is unique in the organization by
-- inventory_sku_fingerprint (upper case, letters and digits only), so a code
-- always points at exactly one variant. Lookups that used to match only the
-- SKU (SKU collisions, the quick import from svwms) now match the other codes
-- too, so a delivery that still uses an old code lands on the existing product
-- instead of creating a duplicate.
--
-- Also merges the three product descriptions into one (decided 29 Nov 2026):
-- sales and purchase descriptions are appended to the description and cleared.

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inventory_variant_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES public.inventory_variants(id) ON DELETE CASCADE,
  code text NOT NULL,
  note text,
  created_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  deleted_at timestamptz,
  CONSTRAINT inventory_variant_codes_code_check
    CHECK (length(btrim(code)) BETWEEN 1 AND 100 AND public.inventory_sku_fingerprint(code) <> ''),
  CONSTRAINT inventory_variant_codes_note_check
    CHECK (note IS NULL OR length(note) <= 200)
);

CREATE UNIQUE INDEX IF NOT EXISTS inventory_variant_codes_org_fingerprint_active_uidx
  ON public.inventory_variant_codes (organization_id, public.inventory_sku_fingerprint(code))
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS inventory_variant_codes_variant_idx
  ON public.inventory_variant_codes (variant_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS inventory_variant_codes_created_by_idx
  ON public.inventory_variant_codes (created_by);

CREATE INDEX IF NOT EXISTS inventory_variant_codes_deleted_by_idx
  ON public.inventory_variant_codes (deleted_by);

ALTER TABLE public.inventory_variant_codes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS inventory_variant_codes_select ON public.inventory_variant_codes;
CREATE POLICY inventory_variant_codes_select ON public.inventory_variant_codes
  FOR SELECT TO authenticated
  USING (deleted_at IS NULL AND public.has_permission(organization_id, 'warehouse.products.read'));

DROP POLICY IF EXISTS inventory_variant_codes_insert ON public.inventory_variant_codes;
CREATE POLICY inventory_variant_codes_insert ON public.inventory_variant_codes
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_permission(organization_id, 'warehouse.products.manage')
    AND created_by = auth.uid()
  );

-- Codes are never edited in place: a wrong code is removed (soft delete) and
-- added again, so the history shows both.
DROP POLICY IF EXISTS inventory_variant_codes_update ON public.inventory_variant_codes;
CREATE POLICY inventory_variant_codes_update ON public.inventory_variant_codes
  FOR UPDATE TO authenticated
  USING (public.has_permission(organization_id, 'warehouse.products.manage'))
  WITH CHECK (public.has_permission(organization_id, 'warehouse.products.manage'));

DROP POLICY IF EXISTS inventory_variant_codes_delete_deny ON public.inventory_variant_codes;
CREATE POLICY inventory_variant_codes_delete_deny ON public.inventory_variant_codes
  FOR DELETE TO authenticated
  USING (false);

REVOKE ALL ON public.inventory_variant_codes FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.inventory_variant_codes TO authenticated;
GRANT ALL ON public.inventory_variant_codes TO service_role;

-- ---------------------------------------------------------------------------
-- Integrity: the row's organization is the variant's, only the soft delete
-- columns change after insert, and a code is never also somebody's SKU.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.inventory_variant_codes_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_fingerprint text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.variant_id IS DISTINCT FROM OLD.variant_id
       OR NEW.code IS DISTINCT FROM OLD.code
       OR NEW.note IS DISTINCT FROM OLD.note
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'A product code can only be removed, not changed' USING ERRCODE = '22023';
    END IF;
    IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
      RAISE EXCEPTION 'A removed product code cannot be restored, add it again' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;

  NEW.code := btrim(NEW.code);
  v_fingerprint := public.inventory_sku_fingerprint(NEW.code);

  IF NOT EXISTS (
    SELECT 1 FROM public.inventory_variants v
    WHERE v.id = NEW.variant_id
      AND v.organization_id = NEW.organization_id
      AND v.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Variant not found in this organization' USING ERRCODE = '23503';
  END IF;

  -- Same lock as inventory_create_import_products and the variant SKU guard.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(NEW.organization_id::text || ':sku:' || v_fingerprint, 0)
  );

  IF EXISTS (
    SELECT 1 FROM public.inventory_variants v
    WHERE v.organization_id = NEW.organization_id
      AND v.deleted_at IS NULL
      AND public.inventory_sku_fingerprint(v.sku) = v_fingerprint
  ) THEN
    RAISE EXCEPTION 'Code % is already a product SKU', NEW.code USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_variant_codes_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS inventory_variant_codes_guard ON public.inventory_variant_codes;
CREATE TRIGGER inventory_variant_codes_guard
  BEFORE INSERT OR UPDATE ON public.inventory_variant_codes
  FOR EACH ROW EXECUTE FUNCTION public.inventory_variant_codes_guard();

-- The other direction: a new or renamed SKU must not be another variant's code.
CREATE OR REPLACE FUNCTION public.inventory_variants_sku_code_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_fingerprint text;
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND public.inventory_sku_fingerprint(NEW.sku) IS NOT DISTINCT FROM public.inventory_sku_fingerprint(OLD.sku)
     AND OLD.deleted_at IS NULL THEN
    RETURN NEW;
  END IF;

  v_fingerprint := public.inventory_sku_fingerprint(NEW.sku);
  IF v_fingerprint IS NULL OR v_fingerprint = '' THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(NEW.organization_id::text || ':sku:' || v_fingerprint, 0)
  );

  IF EXISTS (
    SELECT 1 FROM public.inventory_variant_codes c
    WHERE c.organization_id = NEW.organization_id
      AND c.deleted_at IS NULL
      AND public.inventory_sku_fingerprint(c.code) = v_fingerprint
  ) THEN
    RAISE EXCEPTION 'SKU % is already another code of a product', NEW.sku USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_variants_sku_code_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS inventory_variants_sku_code_guard ON public.inventory_variants;
CREATE TRIGGER inventory_variants_sku_code_guard
  BEFORE INSERT OR UPDATE OF sku, deleted_at ON public.inventory_variants
  FOR EACH ROW EXECUTE FUNCTION public.inventory_variants_sku_code_guard();

-- ---------------------------------------------------------------------------
-- SKU collisions see other codes too (used by the product forms).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.inventory_find_sku_collisions(
  p_organization_id uuid,
  p_skus text[],
  p_exclude_variant_ids uuid[] DEFAULT '{}'::uuid[]
)
RETURNS TABLE (
  sku text,
  variant_id uuid,
  product_id uuid,
  variant_name text,
  product_name text,
  sku_fingerprint text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH requested AS (
    SELECT DISTINCT public.inventory_sku_fingerprint(value) AS sku_fingerprint
    FROM unnest(coalesce(p_skus, '{}'::text[])) AS input(value)
    WHERE public.inventory_sku_fingerprint(value) <> ''
  ),
  matches AS (
    SELECT v.id AS variant_id, public.inventory_sku_fingerprint(v.sku) AS sku_fingerprint
    FROM public.inventory_variants v
    JOIN requested r ON r.sku_fingerprint = public.inventory_sku_fingerprint(v.sku)
    WHERE v.organization_id = p_organization_id
      AND v.deleted_at IS NULL
    UNION
    SELECT c.variant_id, public.inventory_sku_fingerprint(c.code)
    FROM public.inventory_variant_codes c
    JOIN requested r ON r.sku_fingerprint = public.inventory_sku_fingerprint(c.code)
    WHERE c.organization_id = p_organization_id
      AND c.deleted_at IS NULL
  )
  SELECT
    v.sku,
    v.id AS variant_id,
    v.product_id,
    v.name AS variant_name,
    p.name AS product_name,
    m.sku_fingerprint
  FROM matches m
  JOIN public.inventory_variants v
    ON v.id = m.variant_id
  JOIN public.inventory_products p
    ON p.id = v.product_id
   AND p.organization_id = v.organization_id
  WHERE v.organization_id = p_organization_id
    AND v.deleted_at IS NULL
    AND p.deleted_at IS NULL
    AND NOT (v.id = ANY(coalesce(p_exclude_variant_ids, '{}'::uuid[])))
    AND public.has_permission(v.organization_id, 'warehouse.products.read');
$$;

-- ---------------------------------------------------------------------------
-- Quick import: a part known under another code is the existing product.
-- Same as 20261203090000 except for the lookup.
-- ---------------------------------------------------------------------------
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
      AND (
        public.inventory_sku_fingerprint(v.sku) = v_fingerprint
        OR EXISTS (
          SELECT 1 FROM public.inventory_variant_codes c
          WHERE c.variant_id = v.id
            AND c.organization_id = p_organization_id
            AND c.deleted_at IS NULL
            AND public.inventory_sku_fingerprint(c.code) = v_fingerprint
        )
      )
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

-- ---------------------------------------------------------------------------
-- One description instead of three.
-- ---------------------------------------------------------------------------
UPDATE public.inventory_products
SET description = nullif(concat_ws(
      E'\n\n',
      nullif(btrim(description), ''),
      nullif(btrim(sales_description), ''),
      nullif(btrim(purchase_description), '')
    ), ''),
    sales_description = NULL,
    purchase_description = NULL
WHERE nullif(btrim(sales_description), '') IS NOT NULL
   OR nullif(btrim(purchase_description), '') IS NOT NULL;
