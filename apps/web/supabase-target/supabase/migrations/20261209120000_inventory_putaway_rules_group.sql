-- Fixed locations by product group (decided 29 Nov 2026).
--
-- A putaway rule can now point at a product group instead of a single product.
-- A rule for a main group also covers its subgroups. When a product has both a
-- product rule and a group rule, the product rule wins (resolved in the app,
-- LocationFixedAssignmentsService.placementsForProducts).
--
-- Requires 20261208090000_inventory_product_groups.sql (products thread).

ALTER TABLE public.inventory_putaway_rules
  ADD COLUMN IF NOT EXISTS group_id uuid;

ALTER TABLE public.inventory_putaway_rules
  DROP CONSTRAINT IF EXISTS inventory_putaway_rules_group_fk;
ALTER TABLE public.inventory_putaway_rules
  ADD CONSTRAINT inventory_putaway_rules_group_fk
  FOREIGN KEY (group_id) REFERENCES public.inventory_product_groups(id) ON DELETE CASCADE;

ALTER TABLE public.inventory_putaway_rules
  DROP CONSTRAINT IF EXISTS inventory_putaway_rules_target_check;
ALTER TABLE public.inventory_putaway_rules
  ADD CONSTRAINT inventory_putaway_rules_target_check
  CHECK (
    product_id IS NOT NULL
    OR variant_id IS NOT NULL
    OR product_category IS NOT NULL
    OR group_id IS NOT NULL
  );

CREATE INDEX IF NOT EXISTS inventory_putaway_rules_group_idx
  ON public.inventory_putaway_rules (organization_id, branch_id, group_id, priority)
  WHERE deleted_at IS NULL AND group_id IS NOT NULL;

-- The group must belong to the rule's organisation (groups have no composite
-- unique key to reference, so this is checked by a trigger).
CREATE OR REPLACE FUNCTION public.inventory_putaway_rules_group_org_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.group_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.inventory_product_groups g
    WHERE g.id = NEW.group_id AND g.organization_id = NEW.organization_id
  ) THEN
    RAISE EXCEPTION 'Grupa produktów nie należy do tej organizacji'
      USING ERRCODE = '23503', DETAIL = 'PUTAWAY_GROUP_ORG_MISMATCH';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS inventory_putaway_rules_group_org_guard
  ON public.inventory_putaway_rules;
CREATE TRIGGER inventory_putaway_rules_group_org_guard
  BEFORE INSERT OR UPDATE OF group_id, organization_id
  ON public.inventory_putaway_rules
  FOR EACH ROW EXECUTE FUNCTION public.inventory_putaway_rules_group_org_guard();
