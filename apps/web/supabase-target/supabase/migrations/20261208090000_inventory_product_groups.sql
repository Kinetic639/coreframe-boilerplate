-- Product groups with settings (decided 29 Nov 2026).
--
-- A main group works as a template for its products: default product type,
-- default unit, whether a supplier is required, and the fields its products
-- fill in. A main group can have subgroups (one level). A subgroup inherits
-- the main group's settings and can override single keys; its fields are the
-- main group's fields plus its own.
--
-- Examples from AutoStacja: "Towary z importu", "Oryginalne z VGP",
-- "Spoza VGP", "Materiały lakiernicze" with subgroups "z VGP" and "spoza VGP".
--
-- A product belongs to at most one group (inventory_products.group_id). Fixed
-- locations will reference groups as well (a rule for a main group covers its
-- subgroups).

-- ---------------------------------------------------------------------------
-- Groups
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inventory_product_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES public.inventory_product_groups(id) ON DELETE RESTRICT,
  name text NOT NULL,
  description text,
  color text,
  sort_order integer NOT NULL DEFAULT 0,
  -- Known keys: default_product_type (stocked | consumable | service),
  -- default_unit_id (uuid), require_supplier (boolean).
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  updated_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  deleted_at timestamptz,
  CONSTRAINT inventory_product_groups_name_check
    CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  CONSTRAINT inventory_product_groups_description_check
    CHECK (description IS NULL OR length(description) <= 500),
  CONSTRAINT inventory_product_groups_color_check
    CHECK (color IS NULL OR color ~ '^#[0-9A-Fa-f]{6}$'),
  CONSTRAINT inventory_product_groups_not_own_parent
    CHECK (parent_id IS NULL OR parent_id <> id),
  CONSTRAINT inventory_product_groups_settings_check
    CHECK (
      jsonb_typeof(settings) = 'object'
      AND (NOT settings ? 'default_product_type'
           OR settings ->> 'default_product_type' IN ('stocked', 'consumable', 'service'))
      AND (NOT settings ? 'require_supplier'
           OR jsonb_typeof(settings -> 'require_supplier') = 'boolean')
      AND (NOT settings ? 'default_unit_id'
           OR (settings ->> 'default_unit_id') ~ '^[0-9a-fA-F-]{36}$')
    )
);

-- Names are unique among siblings (main groups among main groups, subgroups
-- within one main group).
CREATE UNIQUE INDEX IF NOT EXISTS inventory_product_groups_sibling_name_uidx
  ON public.inventory_product_groups (
    organization_id,
    coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(btrim(name))
  )
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS inventory_product_groups_org_idx
  ON public.inventory_product_groups (organization_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS inventory_product_groups_parent_idx
  ON public.inventory_product_groups (parent_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS inventory_product_groups_created_by_idx
  ON public.inventory_product_groups (created_by);
CREATE INDEX IF NOT EXISTS inventory_product_groups_updated_by_idx
  ON public.inventory_product_groups (updated_by);
CREATE INDEX IF NOT EXISTS inventory_product_groups_deleted_by_idx
  ON public.inventory_product_groups (deleted_by);

-- ---------------------------------------------------------------------------
-- Fields a group's products fill in (custom fields of entity_type product)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inventory_product_group_fields (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  group_id uuid NOT NULL REFERENCES public.inventory_product_groups(id) ON DELETE CASCADE,
  field_id uuid NOT NULL REFERENCES public.inventory_custom_fields(id) ON DELETE CASCADE,
  is_required boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inventory_product_group_fields_unique UNIQUE (group_id, field_id)
);

CREATE INDEX IF NOT EXISTS inventory_product_group_fields_field_idx
  ON public.inventory_product_group_fields (field_id);
CREATE INDEX IF NOT EXISTS inventory_product_group_fields_org_idx
  ON public.inventory_product_group_fields (organization_id);
CREATE INDEX IF NOT EXISTS inventory_product_group_fields_created_by_idx
  ON public.inventory_product_group_fields (created_by);

-- ---------------------------------------------------------------------------
-- Product link
-- ---------------------------------------------------------------------------
ALTER TABLE public.inventory_products
  ADD COLUMN IF NOT EXISTS group_id uuid
  REFERENCES public.inventory_product_groups(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS inventory_products_group_idx
  ON public.inventory_products (organization_id, group_id)
  WHERE deleted_at IS NULL AND group_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Integrity
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.inventory_product_groups_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_parent record;
BEGIN
  NEW.name := btrim(NEW.name);

  IF TG_OP = 'UPDATE' AND NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'A group cannot move to another organization' USING ERRCODE = '22023';
  END IF;

  IF NEW.parent_id IS NOT NULL THEN
    SELECT g.organization_id, g.parent_id, g.deleted_at INTO v_parent
    FROM public.inventory_product_groups g
    WHERE g.id = NEW.parent_id;

    IF NOT FOUND OR v_parent.organization_id <> NEW.organization_id OR v_parent.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Main group not found in this organization' USING ERRCODE = '23503';
    END IF;
    IF v_parent.parent_id IS NOT NULL THEN
      RAISE EXCEPTION 'A subgroup cannot have its own subgroups' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.inventory_product_groups c
      WHERE c.parent_id = NEW.id AND c.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'A group with subgroups cannot become a subgroup' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF NEW.settings ? 'default_unit_id' AND NOT EXISTS (
    SELECT 1 FROM public.inventory_units u
    WHERE u.id = (NEW.settings ->> 'default_unit_id')::uuid
      AND u.organization_id = NEW.organization_id
      AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Default unit not found in this organization' USING ERRCODE = '23503';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.inventory_product_groups c
      WHERE c.parent_id = NEW.id AND c.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Remove the subgroups first' USING ERRCODE = '23503';
    END IF;
    -- Products of a removed group stay without a group.
    UPDATE public.inventory_products
    SET group_id = NULL
    WHERE group_id = NEW.id;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_product_groups_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS inventory_product_groups_guard ON public.inventory_product_groups;
CREATE TRIGGER inventory_product_groups_guard
  BEFORE INSERT OR UPDATE ON public.inventory_product_groups
  FOR EACH ROW EXECUTE FUNCTION public.inventory_product_groups_guard();

CREATE OR REPLACE FUNCTION public.inventory_product_group_fields_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.inventory_product_groups g
    WHERE g.id = NEW.group_id AND g.organization_id = NEW.organization_id AND g.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Group not found in this organization' USING ERRCODE = '23503';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.inventory_custom_fields f
    WHERE f.id = NEW.field_id
      AND f.organization_id = NEW.organization_id
      AND f.entity_type = 'product'
      AND f.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Product field not found in this organization' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_product_group_fields_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS inventory_product_group_fields_guard ON public.inventory_product_group_fields;
CREATE TRIGGER inventory_product_group_fields_guard
  BEFORE INSERT OR UPDATE ON public.inventory_product_group_fields
  FOR EACH ROW EXECUTE FUNCTION public.inventory_product_group_fields_guard();

-- A product's group must be a live group of the product's organization.
CREATE OR REPLACE FUNCTION public.inventory_products_group_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.group_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.group_id IS NOT DISTINCT FROM OLD.group_id THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.inventory_product_groups g
    WHERE g.id = NEW.group_id AND g.organization_id = NEW.organization_id AND g.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Group not found in this organization' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_products_group_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS inventory_products_group_guard ON public.inventory_products;
CREATE TRIGGER inventory_products_group_guard
  BEFORE INSERT OR UPDATE OF group_id ON public.inventory_products
  FOR EACH ROW EXECUTE FUNCTION public.inventory_products_group_guard();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
ALTER TABLE public.inventory_product_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_product_group_fields ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS inventory_product_groups_select ON public.inventory_product_groups;
CREATE POLICY inventory_product_groups_select ON public.inventory_product_groups
  FOR SELECT TO authenticated
  USING (deleted_at IS NULL AND public.has_permission(organization_id, 'warehouse.products.read'));

DROP POLICY IF EXISTS inventory_product_groups_insert ON public.inventory_product_groups;
CREATE POLICY inventory_product_groups_insert ON public.inventory_product_groups
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_permission(organization_id, 'warehouse.products.manage')
    AND created_by = auth.uid()
    AND deleted_at IS NULL
  );

DROP POLICY IF EXISTS inventory_product_groups_update ON public.inventory_product_groups;
CREATE POLICY inventory_product_groups_update ON public.inventory_product_groups
  FOR UPDATE TO authenticated
  USING (deleted_at IS NULL AND public.has_permission(organization_id, 'warehouse.products.manage'))
  WITH CHECK (public.has_permission(organization_id, 'warehouse.products.manage'));

DROP POLICY IF EXISTS inventory_product_groups_delete_deny ON public.inventory_product_groups;
CREATE POLICY inventory_product_groups_delete_deny ON public.inventory_product_groups
  FOR DELETE TO authenticated USING (false);

DROP POLICY IF EXISTS inventory_product_group_fields_select ON public.inventory_product_group_fields;
CREATE POLICY inventory_product_group_fields_select ON public.inventory_product_group_fields
  FOR SELECT TO authenticated
  USING (public.has_permission(organization_id, 'warehouse.products.read'));

DROP POLICY IF EXISTS inventory_product_group_fields_insert ON public.inventory_product_group_fields;
CREATE POLICY inventory_product_group_fields_insert ON public.inventory_product_group_fields
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_permission(organization_id, 'warehouse.products.manage')
    AND created_by = auth.uid()
  );

DROP POLICY IF EXISTS inventory_product_group_fields_update ON public.inventory_product_group_fields;
CREATE POLICY inventory_product_group_fields_update ON public.inventory_product_group_fields
  FOR UPDATE TO authenticated
  USING (public.has_permission(organization_id, 'warehouse.products.manage'))
  WITH CHECK (public.has_permission(organization_id, 'warehouse.products.manage'));

DROP POLICY IF EXISTS inventory_product_group_fields_delete ON public.inventory_product_group_fields;
CREATE POLICY inventory_product_group_fields_delete ON public.inventory_product_group_fields
  FOR DELETE TO authenticated
  USING (public.has_permission(organization_id, 'warehouse.products.manage'));

REVOKE ALL ON public.inventory_product_groups FROM anon;
REVOKE ALL ON public.inventory_product_group_fields FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.inventory_product_groups TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.inventory_product_group_fields TO authenticated;
GRANT ALL ON public.inventory_product_groups TO service_role;
GRANT ALL ON public.inventory_product_group_fields TO service_role;
