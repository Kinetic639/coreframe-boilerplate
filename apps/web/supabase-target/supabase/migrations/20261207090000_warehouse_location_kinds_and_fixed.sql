-- Locations: a simple model.
--
-- 1. Kinds (rodzaje) are only how a location looks: a name, an icon, a colour
--    and a short code prefix the location generator uses (Regał = "R").
--    Each organisation manages its own list under Settings; it starts with
--    Magazyn, Strefa, Regał, Szafa, Półka, Miejsce. A kind never changes how
--    stock behaves. A kind in use cannot be deleted, only hidden.
-- 2. Behaviour (zachowanie) stays fixed and is the existing `purpose`:
--      standard  - ordinary location (holds stock or groups others)
--      receiving - one per branch, every PZ lands here (unchanged)
--      fixed     - NEW: a home for assigned products (kuwety, szafa z klejami);
--                  putaway suggests it. `only_assigned_items` makes the app
--                  warn when anything else is put there.
--    Products are assigned to a fixed location with the existing
--    inventory_putaway_rules table (product or variant -> location). Product
--    groups are added there once the product groups migration has landed.

-- ── Kinds ────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.warehouse_location_kinds (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  name            text NOT NULL,
  icon_name       text NOT NULL DEFAULT 'Box',
  color           text,
  code_prefix     text,
  sort_order      integer NOT NULL DEFAULT 0,
  is_hidden       boolean NOT NULL DEFAULT false,
  seed_key        text,
  created_by      uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_by      uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wlk_name_length CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  CONSTRAINT wlk_prefix_format CHECK (code_prefix IS NULL OR code_prefix ~ '^[A-Za-z0-9]{1,4}$'),
  CONSTRAINT wlk_color_format CHECK (color IS NULL OR color ~ '^#[0-9A-Fa-f]{6}$'),
  CONSTRAINT wlk_sort_order_non_neg CHECK (sort_order >= 0),
  CONSTRAINT wlk_id_org_unique UNIQUE (id, organization_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS wlk_name_unique_in_org
  ON public.warehouse_location_kinds (organization_id, lower(btrim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS wlk_seed_unique_in_org
  ON public.warehouse_location_kinds (organization_id, seed_key)
  WHERE seed_key IS NOT NULL;

DROP TRIGGER IF EXISTS warehouse_location_kinds_updated_at ON public.warehouse_location_kinds;
CREATE TRIGGER warehouse_location_kinds_updated_at
  BEFORE UPDATE ON public.warehouse_location_kinds
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.warehouse_location_kinds ENABLE ROW LEVEL SECURITY;

-- Managing kinds is an organisation setting: anyone who manages locations in
-- the organisation or in any of its branches may change the list.
CREATE OR REPLACE FUNCTION public.can_manage_location_kinds(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.user_effective_permissions p
     WHERE p.organization_id = p_org_id
       AND p.user_id = auth.uid()
       AND p.permission_slug_exact = 'warehouse.locations.manage'
  );
$function$;

REVOKE ALL ON FUNCTION public.can_manage_location_kinds(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_location_kinds(uuid) TO authenticated;

DROP POLICY IF EXISTS wlk_select ON public.warehouse_location_kinds;
CREATE POLICY wlk_select ON public.warehouse_location_kinds
  FOR SELECT TO authenticated
  USING (public.is_org_member(organization_id));

DROP POLICY IF EXISTS wlk_insert ON public.warehouse_location_kinds;
CREATE POLICY wlk_insert ON public.warehouse_location_kinds
  FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_location_kinds(organization_id));

DROP POLICY IF EXISTS wlk_update ON public.warehouse_location_kinds;
CREATE POLICY wlk_update ON public.warehouse_location_kinds
  FOR UPDATE TO authenticated
  USING (public.can_manage_location_kinds(organization_id))
  WITH CHECK (public.can_manage_location_kinds(organization_id));

DROP POLICY IF EXISTS wlk_delete ON public.warehouse_location_kinds;
CREATE POLICY wlk_delete ON public.warehouse_location_kinds
  FOR DELETE TO authenticated
  USING (public.can_manage_location_kinds(organization_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.warehouse_location_kinds TO authenticated;

-- Default kinds for an organisation. Idempotent: an existing seed is kept as
-- the organisation edited it.
CREATE OR REPLACE FUNCTION public.seed_warehouse_location_kinds(p_org_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  INSERT INTO public.warehouse_location_kinds
    (organization_id, seed_key, name, icon_name, color, code_prefix, sort_order)
  VALUES
    (p_org_id, 'warehouse', 'Magazyn', 'Database',    '#6366F1', 'MAG', 0),
    (p_org_id, 'zone',      'Strefa',  'Layers',      '#8B5CF6', 'S',   1),
    (p_org_id, 'rack',      'Regał',   'Server',      '#3B82F6', 'R',   2),
    (p_org_id, 'cabinet',   'Szafa',   'Archive',     '#0EA5E9', 'SZ',  3),
    (p_org_id, 'shelf',     'Półka',   'Layout',      '#10B981', 'P',   4),
    (p_org_id, 'bin',       'Miejsce', 'Box',         '#F59E0B', 'M',   5)
  ON CONFLICT DO NOTHING;
$function$;

REVOKE ALL ON FUNCTION public.seed_warehouse_location_kinds(uuid) FROM PUBLIC, anon, authenticated;

SELECT public.seed_warehouse_location_kinds(o.id) FROM public.organizations o;

CREATE OR REPLACE FUNCTION public.organizations_seed_location_kinds()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.seed_warehouse_location_kinds(NEW.id);
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS organizations_seed_location_kinds ON public.organizations;
CREATE TRIGGER organizations_seed_location_kinds
  AFTER INSERT ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.organizations_seed_location_kinds();

-- ── Locations: kind, fixed behaviour ─────────────────────────────────────────

ALTER TABLE public.warehouse_locations
  ADD COLUMN IF NOT EXISTS kind_id uuid,
  ADD COLUMN IF NOT EXISTS only_assigned_items boolean NOT NULL DEFAULT false;

ALTER TABLE public.warehouse_locations
  DROP CONSTRAINT IF EXISTS warehouse_locations_kind_fk;
ALTER TABLE public.warehouse_locations
  ADD CONSTRAINT warehouse_locations_kind_fk
  FOREIGN KEY (kind_id, organization_id)
  REFERENCES public.warehouse_location_kinds (id, organization_id)
  ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS warehouse_locations_kind_idx
  ON public.warehouse_locations (organization_id, kind_id)
  WHERE kind_id IS NOT NULL AND deleted_at IS NULL;

ALTER TABLE public.warehouse_locations
  DROP CONSTRAINT IF EXISTS warehouse_locations_purpose_check;
ALTER TABLE public.warehouse_locations
  ADD CONSTRAINT warehouse_locations_purpose_check
  CHECK (purpose = ANY (ARRAY['standard'::text, 'receiving'::text, 'fixed'::text]));

-- A fixed location holds stock; "only assigned items" only makes sense there.
ALTER TABLE public.warehouse_locations
  DROP CONSTRAINT IF EXISTS warehouse_locations_fixed_must_be_stockable;
ALTER TABLE public.warehouse_locations
  ADD CONSTRAINT warehouse_locations_fixed_must_be_stockable
  CHECK (purpose <> 'fixed' OR can_store_inventory = true);
ALTER TABLE public.warehouse_locations
  DROP CONSTRAINT IF EXISTS warehouse_locations_only_assigned_needs_fixed;
ALTER TABLE public.warehouse_locations
  ADD CONSTRAINT warehouse_locations_only_assigned_needs_fixed
  CHECK (only_assigned_items = false OR purpose = 'fixed');

-- Backfill a kind from the names people already use; the rest stays without
-- a kind (a kind is optional).
UPDATE public.warehouse_locations wl
   SET kind_id = k.id
  FROM public.warehouse_location_kinds k
 WHERE k.organization_id = wl.organization_id
   AND wl.kind_id IS NULL
   AND k.seed_key = CASE
     WHEN wl.name ~* '^\s*(rega[łl]|stojak)' THEN 'rack'
     WHEN wl.name ~* '^\s*szaf'               THEN 'cabinet'
     WHEN wl.name ~* '^\s*p[óo][łl]k'          THEN 'shelf'
     WHEN wl.name ~* '^\s*(kuwet|pojemnik|miejsce|bin)' THEN 'bin'
     WHEN wl.name ~* '^\s*strefa' AND wl.purpose <> 'receiving' THEN 'zone'
     WHEN wl.name ~* '^\s*magazyn'             THEN 'warehouse'
     ELSE NULL
   END;
