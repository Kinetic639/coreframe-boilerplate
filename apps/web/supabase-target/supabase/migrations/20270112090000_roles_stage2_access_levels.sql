-- ============================================================================
-- Roles, stage 2: access levels and starter roles
--
-- People give access by choosing a level per module ("Magazyn: Pracownik")
-- instead of ticking single permissions. The manifest lives in
-- packages/contracts/src/access-levels.ts; module_access_levels and
-- role_templates below hold the same data (a test keeps them equal).
--
--  1. module_access_levels: module, level, rank and the permissions each
--     level adds. '_base' = every member, '_erp' = any ERP module level.
--  2. role_templates: the starter roles every organization gets.
--  3. roles.access (level per module; NULL = a hand-picked permission list),
--     roles.extra_permissions (single switches), roles.template_key.
--     role_permissions is computed from them, so the permission compiler and
--     every RLS policy keep working unchanged.
--  4. set_role_access (new RPC), set_role_permissions (a hand-picked list
--     turns a role into a custom list), write_role_permissions (shared diff).
--  5. Every active member holds the base bundle (compile_user_permissions,
--     Source M). The system role org_member is no longer given out: an
--     invitation without roles gives the organization's "Pracownik" role.
--  6. New organizations get the starter roles; existing ones get them now.
--     Members who held only org_member move to "Pracownik". The portal role
--     "Doradca (portal)" becomes the organization's requester role.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Levels
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.module_access_levels (
  module          text    NOT NULL,
  level           text    NOT NULL,
  rank            integer NOT NULL CHECK (rank >= 1),
  erp             boolean NOT NULL DEFAULT false,
  permission_slug text    NOT NULL,
  PRIMARY KEY (module, level, permission_slug)
);

COMMENT ON TABLE public.module_access_levels IS
  'Access levels per module and the permissions each level adds to the level below. Mirrors packages/contracts/src/access-levels.ts.';

ALTER TABLE public.module_access_levels ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS module_access_levels_select ON public.module_access_levels;
CREATE POLICY module_access_levels_select ON public.module_access_levels
  FOR SELECT TO authenticated USING (true);
GRANT SELECT ON public.module_access_levels TO authenticated;

DELETE FROM public.module_access_levels;
INSERT INTO public.module_access_levels (module, level, rank, erp, permission_slug) VALUES
('warehouse', 'view', 1, true, 'module.warehouse.access'),
  ('warehouse', 'view', 1, true, 'warehouse.read'),
  ('warehouse', 'view', 1, true, 'warehouse.products.read'),
  ('warehouse', 'view', 1, true, 'warehouse.inventory.read'),
  ('warehouse', 'view', 1, true, 'warehouse.locations.read'),
  ('warehouse', 'view', 1, true, 'warehouse.layouts.read'),
  ('warehouse', 'view', 1, true, 'warehouse.reports.read'),
  ('warehouse', 'view', 1, true, 'warehouse.audits.read'),
  ('warehouse', 'view', 1, true, 'warehouse.procurement.read'),
  ('warehouse', 'view', 1, true, 'qr.read'),
  ('warehouse', 'work', 2, true, 'warehouse.inventory.operate'),
  ('warehouse', 'work', 2, true, 'qr.assign'),
  ('warehouse', 'work', 2, true, 'crm.parties.quick_create'),
  ('warehouse', 'manage', 3, true, 'warehouse.products.manage'),
  ('warehouse', 'manage', 3, true, 'warehouse.products.archive'),
  ('warehouse', 'manage', 3, true, 'warehouse.locations.manage'),
  ('warehouse', 'manage', 3, true, 'warehouse.layouts.manage'),
  ('warehouse', 'manage', 3, true, 'warehouse.layouts.publish'),
  ('warehouse', 'manage', 3, true, 'warehouse.inventory.adjust'),
  ('warehouse', 'manage', 3, true, 'warehouse.inventory.reverse'),
  ('warehouse', 'manage', 3, true, 'warehouse.audits.manage'),
  ('warehouse', 'manage', 3, true, 'warehouse.procurement.manage'),
  ('warehouse', 'manage', 3, true, 'warehouse.imports.manage'),
  ('warehouse', 'manage', 3, true, 'warehouse.pricing.read'),
  ('warehouse', 'manage', 3, true, 'warehouse.pricing.manage'),
  ('warehouse', 'manage', 3, true, 'warehouse.settings.manage'),
  ('warehouse', 'manage', 3, true, 'warehouse.structure.manage'),
  ('warehouse', 'manage', 3, true, 'qr.create'),
  ('warehouse', 'manage', 3, true, 'qr.export'),
  ('warehouse', 'manage', 3, true, 'qr.revoke'),
  ('wdd_matcher', 'view', 1, true, 'wdd_matcher.read'),
  ('wdd_matcher', 'work', 2, true, 'wdd_matcher.upload'),
  ('wdd_matcher', 'work', 2, true, 'wdd_matcher.review'),
  ('wdd_matcher', 'manage', 3, true, 'wdd_matcher.approve'),
  ('planning', 'view', 1, true, 'module.planning.access'),
  ('planning', 'view', 1, true, 'planning.read'),
  ('planning', 'view', 1, true, 'planning.boards.read'),
  ('planning', 'view', 1, true, 'planning.tasks.read'),
  ('planning', 'view', 1, true, 'planning.notes.read'),
  ('planning', 'view', 1, true, 'planning.team.read'),
  ('planning', 'work', 2, true, 'planning.boards.create'),
  ('planning', 'work', 2, true, 'planning.boards.update'),
  ('planning', 'work', 2, true, 'planning.tasks.create'),
  ('planning', 'work', 2, true, 'planning.tasks.update'),
  ('planning', 'work', 2, true, 'planning.tasks.assign'),
  ('planning', 'work', 2, true, 'planning.notes.create'),
  ('planning', 'manage', 3, true, 'planning.boards.delete'),
  ('planning', 'manage', 3, true, 'planning.tasks.delete'),
  ('planning', 'manage', 3, true, 'planning.notes.manage'),
  ('planning', 'manage', 3, true, 'planning.notes.publish'),
  ('planning', 'manage', 3, true, 'planning.notes.important'),
  ('planning', 'manage', 3, true, 'planning.absences.manage'),
  ('planning', 'manage', 3, true, 'planning.resources.manage'),
  ('planning', 'manage', 3, true, 'planning.settings.manage'),
  ('crm', 'view', 1, true, 'module.crm.access'),
  ('crm', 'view', 1, true, 'crm.read'),
  ('crm', 'view', 1, true, 'crm.parties.read'),
  ('crm', 'view', 1, true, 'crm.contacts.read'),
  ('crm', 'work', 2, true, 'crm.parties.create'),
  ('crm', 'work', 2, true, 'crm.parties.update'),
  ('crm', 'work', 2, true, 'crm.parties.quick_create'),
  ('crm', 'work', 2, true, 'crm.contacts.create'),
  ('crm', 'work', 2, true, 'crm.contacts.update'),
  ('crm', 'manage', 3, true, 'crm.parties.delete'),
  ('crm', 'manage', 3, true, 'crm.contacts.delete'),
  ('crm', 'manage', 3, true, 'crm.settings.manage'),
  ('helpdesk', 'send', 1, false, 'module.helpdesk.access'),
  ('helpdesk', 'send', 1, false, 'helpdesk.read'),
  ('helpdesk', 'send', 1, false, 'helpdesk.tickets.read'),
  ('helpdesk', 'send', 1, false, 'helpdesk.tickets.create'),
  ('helpdesk', 'handle', 2, false, 'helpdesk.tickets.manage'),
  ('helpdesk', 'manage', 3, false, 'helpdesk.manage'),
  ('helpdesk', 'manage', 3, false, 'helpdesk.settings.manage'),
  ('helpdesk', 'manage', 3, false, 'helpdesk.ticket-types.manage'),
  ('workshop', 'view', 1, true, 'module.workshop.access'),
  ('workshop', 'view', 1, true, 'workshop.read'),
  ('workshop', 'view', 1, true, 'workshop.repair_orders.read'),
  ('workshop', 'work', 2, true, 'workshop.repair_orders.manage_own'),
  ('workshop', 'manage', 3, true, 'workshop.repair_orders.manage_all'),
  ('workshop', 'manage', 3, true, 'workshop.manage'),
  ('admin', 'people', 1, true, 'module.organization-management.access'),
  ('admin', 'people', 1, true, 'members.read'),
  ('admin', 'people', 1, true, 'members.manage'),
  ('admin', 'people', 1, true, 'invites.read'),
  ('admin', 'people', 1, true, 'invites.create'),
  ('admin', 'people', 1, true, 'invites.cancel'),
  ('admin', 'full', 2, true, 'org.update'),
  ('admin', 'full', 2, true, 'branches.read'),
  ('admin', 'full', 2, true, 'branches.create'),
  ('admin', 'full', 2, true, 'branches.update'),
  ('admin', 'full', 2, true, 'branches.delete'),
  ('admin', 'full', 2, true, 'branches.view.any'),
  ('admin', 'full', 2, true, 'branches.view.update.any'),
  ('admin', 'full', 2, true, 'branches.view.remove.any'),
  ('admin', 'full', 2, true, 'module.analytics.access'),
  ('admin', 'full', 2, true, 'analytics.read'),
  ('admin', 'full', 2, true, 'analytics.activity.read'),
  ('admin', 'full', 2, true, 'analytics.reports.read'),
  ('admin', 'full', 2, true, 'analytics.audit.read'),
  ('admin', 'full', 2, true, 'analytics.exports.manage'),
  ('admin', 'full', 2, true, 'audit.events.read'),
  ('admin', 'full', 2, true, 'events.org_activity.read'),
  ('_base', 'on', 1, false, 'account.*'),
  ('_base', 'on', 1, false, 'self.*'),
  ('_base', 'on', 1, false, 'org.read'),
  ('_base', 'on', 1, false, 'module.home.access'),
  ('_erp', 'on', 1, false, 'app.erp.access'),
  ('_erp', 'on', 1, false, 'branches.read'),
  ('_erp', 'on', 1, false, 'members.read'),
  ('_erp', 'on', 1, false, 'messages.use'),
  ('_erp', 'on', 1, false, 'module.tools.access'),
  ('_erp', 'on', 1, false, 'tools.read'),
  ('_erp', 'on', 1, false, 'tools.manage');

-- ----------------------------------------------------------------------------
-- 2. Starter roles
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.role_templates (
  key               text    PRIMARY KEY,
  sort              integer NOT NULL,
  name              text    NOT NULL,
  description       text,
  access            jsonb   NOT NULL,
  extra_permissions text[]  NOT NULL DEFAULT '{}'
);

ALTER TABLE public.role_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS role_templates_select ON public.role_templates;
CREATE POLICY role_templates_select ON public.role_templates
  FOR SELECT TO authenticated USING (true);
GRANT SELECT ON public.role_templates TO authenticated;

DELETE FROM public.role_templates;
INSERT INTO public.role_templates (key, sort, name, description, access, extra_permissions) VALUES
('administrator', 1, 'Administrator', 'Prowadzi system: pełny dostęp do modułów i administracji, bez płatności.', '{"warehouse":"manage","wdd_matcher":"manage","planning":"manage","crm":"manage","helpdesk":"manage","workshop":"manage","admin":"full"}'::jsonb, array[]::text[]),
  ('manager', 2, 'Kierownik', 'Szef zespołu lub oddziału: zarządza pracą i zaprasza ludzi.', '{"warehouse":"manage","wdd_matcher":"manage","planning":"manage","crm":"work","helpdesk":"manage","workshop":"manage","admin":"people"}'::jsonb, array[]::text[]),
  ('employee', 3, 'Pracownik', 'Domyślna rola przy zaproszeniu: codzienna praca w ERP i obsługa zgłoszeń.', '{"warehouse":"work","wdd_matcher":"work","planning":"work","crm":"view","helpdesk":"handle","workshop":"work"}'::jsonb, array['warehouse.pricing.read']::text[]),
  ('warehouse_worker', 4, 'Magazynier', 'Praca w magazynie: przyjęcia, wydania, przesunięcia, liczenie.', '{"warehouse":"work","wdd_matcher":"work","planning":"work"}'::jsonb, array[]::text[]),
  ('customer_service', 5, 'Obsługa klienta', 'CRM i zgłoszenia, podgląd magazynu.', '{"warehouse":"view","planning":"work","crm":"work","helpdesk":"manage"}'::jsonb, array[]::text[]),
  ('viewer', 6, 'Tylko podgląd', 'Księgowość lub audytor: wszystko do podglądu, bez zmian.', '{"warehouse":"view","wdd_matcher":"view","planning":"view","crm":"view","helpdesk":"send","workshop":"view"}'::jsonb, array[]::text[]),
  ('requester', 7, 'Zgłaszający', 'Tylko aplikacja Zgłoszenia: wysyła zgłoszenia i widzi swoje. Bez dostępu do ERP.', '{"helpdesk":"send"}'::jsonb, array[]::text[]);

-- ----------------------------------------------------------------------------
-- 3. Roles carry their levels
-- ----------------------------------------------------------------------------
ALTER TABLE public.roles
  ADD COLUMN IF NOT EXISTS access            jsonb,
  ADD COLUMN IF NOT EXISTS extra_permissions text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS template_key      text;

COMMENT ON COLUMN public.roles.access IS
  'Level per module, e.g. {"warehouse":"work"}. NULL = the role is a hand-picked permission list.';
COMMENT ON COLUMN public.roles.extra_permissions IS
  'Single permissions switched on above the levels.';
COMMENT ON COLUMN public.roles.template_key IS
  'The starter role this role was made from (role_templates.key).';

CREATE UNIQUE INDEX IF NOT EXISTS roles_org_template_key_unique
  ON public.roles (organization_id, template_key)
  WHERE template_key IS NOT NULL AND deleted_at IS NULL;

-- Permissions held by a role with these levels and switches.
CREATE OR REPLACE FUNCTION public.role_permission_slugs_for_access(p_access jsonb, p_extra text[])
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  WITH chosen AS (
    SELECT e.key AS module, e.value AS level
    FROM jsonb_each_text(coalesce(p_access, '{}'::jsonb)) e
  ),
  ranks AS (
    SELECT DISTINCT c.module, mal.rank, mal.erp
    FROM chosen c
    JOIN public.module_access_levels mal ON mal.module = c.module AND mal.level = c.level
    WHERE c.module NOT LIKE '\_%'
  ),
  slugs AS (
    SELECT mal.permission_slug AS slug
    FROM ranks r
    JOIN public.module_access_levels mal ON mal.module = r.module AND mal.rank <= r.rank
    UNION
    SELECT mal.permission_slug FROM public.module_access_levels mal WHERE mal.module = '_base'
    UNION
    SELECT mal.permission_slug FROM public.module_access_levels mal
    WHERE mal.module = '_erp' AND EXISTS (SELECT 1 FROM ranks WHERE ranks.erp)
    UNION
    SELECT s FROM unnest(coalesce(p_extra, ARRAY[]::text[])) s
  )
  SELECT coalesce(array_agg(DISTINCT slug ORDER BY slug), ARRAY[]::text[]) FROM slugs;
$function$;

-- ----------------------------------------------------------------------------
-- 4. Writing a role's permissions
-- ----------------------------------------------------------------------------
-- Shared diff: removes rows not in p_slugs, adds missing ones, recompiles each
-- holder once. Internal: callers check rights first. The grant guards on
-- role_permissions still apply.
CREATE OR REPLACE FUNCTION public.write_role_permissions(p_role_id uuid, p_slugs text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_slugs   text[] := ARRAY(SELECT DISTINCT s FROM unnest(coalesce(p_slugs, ARRAY[]::text[])) s);
  v_added   integer := 0;
  v_removed integer := 0;
  v_rec     record;
BEGIN
  PERFORM set_config('app.defer_role_compile', 'on', true);

  DELETE FROM public.role_permissions rp
  USING public.permissions p
  WHERE rp.role_id = p_role_id
    AND p.id = rp.permission_id
    AND NOT (p.slug = ANY (v_slugs) AND p.deleted_at IS NULL);
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  INSERT INTO public.role_permissions (role_id, permission_id, allowed, deleted_at)
  SELECT p_role_id, p.id, true, NULL
  FROM public.permissions p
  WHERE p.slug = ANY (v_slugs)
    AND p.deleted_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.role_permissions rp
      WHERE rp.role_id = p_role_id AND rp.permission_id = p.id
        AND rp.deleted_at IS NULL AND rp.allowed
    )
  ON CONFLICT (role_id, permission_id) DO UPDATE
    SET allowed = true, deleted_at = NULL;
  GET DIAGNOSTICS v_added = ROW_COUNT;

  PERFORM set_config('app.defer_role_compile', 'off', true);

  IF v_added + v_removed > 0 THEN
    FOR v_rec IN
      SELECT DISTINCT
        ura.user_id,
        CASE ura.scope WHEN 'org' THEN ura.scope_id ELSE b.organization_id END AS org_id
      FROM public.user_role_assignments ura
      LEFT JOIN public.branches b ON b.id = ura.scope_id AND ura.scope = 'branch'
      WHERE ura.role_id = p_role_id AND ura.deleted_at IS NULL
    LOOP
      IF v_rec.org_id IS NOT NULL THEN
        PERFORM public.compile_user_permissions(v_rec.user_id, v_rec.org_id);
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('added', v_added, 'removed', v_removed);
END;
$function$;

REVOKE ALL ON FUNCTION public.write_role_permissions(uuid, text[]) FROM PUBLIC, anon, authenticated;

-- Recompute a level-based role from its levels and switches.
CREATE OR REPLACE FUNCTION public.apply_role_access(p_role_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role public.roles%rowtype;
BEGIN
  SELECT * INTO v_role FROM public.roles WHERE id = p_role_id AND deleted_at IS NULL;
  IF NOT FOUND OR v_role.access IS NULL THEN
    RETURN jsonb_build_object('added', 0, 'removed', 0);
  END IF;
  RETURN public.write_role_permissions(
    p_role_id,
    ARRAY(
      SELECT s FROM unnest(public.role_permission_slugs_for_access(v_role.access, v_role.extra_permissions)) s
      WHERE EXISTS (SELECT 1 FROM public.permissions p WHERE p.slug = s AND p.deleted_at IS NULL)
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.apply_role_access(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_role_permissions(p_role_id uuid, p_slugs text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role    public.roles%rowtype;
  v_slugs   text[] := ARRAY(SELECT DISTINCT s FROM unnest(coalesce(p_slugs, ARRAY[]::text[])) s);
  v_unknown text[];
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_role FROM public.roles WHERE id = p_role_id AND deleted_at IS NULL;
  IF NOT FOUND OR v_role.is_basic OR v_role.organization_id IS NULL THEN
    RAISE EXCEPTION 'ROLE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.is_org_member(v_role.organization_id)
     OR NOT public.has_permission(v_role.organization_id, 'members.manage') THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT array_agg(s) INTO v_unknown
  FROM unnest(v_slugs) s
  WHERE NOT EXISTS (SELECT 1 FROM public.permissions p WHERE p.slug = s AND p.deleted_at IS NULL);
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'UNKNOWN_PERMISSIONS: %', array_to_string(v_unknown, ', ') USING ERRCODE = '22023';
  END IF;

  -- A hand-picked list replaces the levels: the role becomes a custom list.
  UPDATE public.roles SET access = NULL, extra_permissions = '{}' WHERE id = p_role_id AND access IS NOT NULL;

  RETURN public.write_role_permissions(p_role_id, v_slugs);
END;
$function$;

REVOKE ALL ON FUNCTION public.set_role_permissions(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_role_permissions(uuid, text[]) TO authenticated;

-- Give a role levels and switches (the role editor's save).
CREATE OR REPLACE FUNCTION public.set_role_access(p_role_id uuid, p_access jsonb, p_extra text[] DEFAULT '{}')
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role    public.roles%rowtype;
  v_access  jsonb := coalesce(p_access, '{}'::jsonb);
  v_extra   text[] := ARRAY(SELECT DISTINCT s FROM unnest(coalesce(p_extra, ARRAY[]::text[])) s);
  v_bad     text[];
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_role FROM public.roles WHERE id = p_role_id AND deleted_at IS NULL;
  IF NOT FOUND OR v_role.is_basic OR v_role.organization_id IS NULL THEN
    RAISE EXCEPTION 'ROLE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.is_org_member(v_role.organization_id)
     OR NOT public.has_permission(v_role.organization_id, 'members.manage') THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(v_access) <> 'object' THEN
    RAISE EXCEPTION 'UNKNOWN_ACCESS_LEVEL: access must be an object' USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(e.key || '=' || e.value) INTO v_bad
  FROM jsonb_each_text(v_access) e
  WHERE e.key LIKE '\_%'
     OR NOT EXISTS (
       SELECT 1 FROM public.module_access_levels mal
       WHERE mal.module = e.key AND mal.level = e.value
     );
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'UNKNOWN_ACCESS_LEVEL: %', array_to_string(v_bad, ', ') USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(s) INTO v_bad
  FROM unnest(v_extra) s
  WHERE NOT EXISTS (SELECT 1 FROM public.permissions p WHERE p.slug = s AND p.deleted_at IS NULL);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'UNKNOWN_PERMISSIONS: %', array_to_string(v_bad, ', ') USING ERRCODE = '22023';
  END IF;

  UPDATE public.roles
     SET access = v_access, extra_permissions = v_extra
   WHERE id = p_role_id;

  RETURN public.apply_role_access(p_role_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.set_role_access(uuid, jsonb, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_role_access(uuid, jsonb, text[]) TO authenticated;

-- A level that gains or loses a permission updates every role with levels.
CREATE OR REPLACE FUNCTION public.trigger_reapply_role_access()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN SELECT id FROM public.roles WHERE access IS NOT NULL AND deleted_at IS NULL LOOP
    PERFORM public.apply_role_access(v_id);
  END LOOP;
  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS module_access_levels_reapply ON public.module_access_levels;
CREATE TRIGGER module_access_levels_reapply
  AFTER INSERT OR UPDATE OR DELETE ON public.module_access_levels
  FOR EACH STATEMENT EXECUTE FUNCTION public.trigger_reapply_role_access();

-- ----------------------------------------------------------------------------
-- 5. Base bundle for every member; invitations without org_member
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.compile_user_permissions(p_user_id uuid, p_organization_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  -- Membership gate: wipe permissions if user is not an active member.
  if not exists (
    select 1 from public.organization_members
    where user_id        = p_user_id
      and organization_id = p_organization_id
      and status          = 'active'
      and deleted_at      is null
  ) then
    delete from public.user_effective_permissions
    where user_id        = p_user_id
      and organization_id = p_organization_id;
    return;
  end if;

  -- Advisory lock: prevent concurrent compilation for same (user, org).
  perform pg_advisory_xact_lock(
    hashtext(p_user_id::text || p_organization_id::text)
  );

  -- Wipe existing compiled permissions for this (user, org).
  delete from public.user_effective_permissions
  where user_id        = p_user_id
    and organization_id = p_organization_id;

  -- INSERT 1: org-scoped permissions (branch_id = NULL)
  --   Source M: the base bundle of every member
  --   Source O: the owner holds every live concrete permission except the
  --             platform's own
  --   Source A: org-scope role assignments
  --   Source B: grant overrides
  --   Revoke overrides filter sources O and A.
  insert into public.user_effective_permissions (
    user_id, organization_id, permission_slug, permission_slug_exact,
    source_type, branch_id, compiled_at
  )
  -- DISTINCT ON: one row per concrete slug even when it comes from several
  -- sources (e.g. owner + a role, or 'warehouse.*' and 'warehouse.read').
  select distinct on (base.permission_slug_exact)
    p_user_id, p_organization_id,
    base.permission_slug, base.permission_slug_exact,
    base.source_type, null::uuid, now()
  from (
    -- Source O: owner
    select
      p.slug as permission_slug,
      p.slug as permission_slug_exact,
      'role' as source_type
    from public.permissions p
    where p.deleted_at is null
      and p.slug not like '%*%'
      and p.category <> 'superadmin'
      and exists (
        select 1
        from public.user_role_assignments ura
        join public.roles r on r.id = ura.role_id
        where ura.user_id    = p_user_id
          and ura.scope      = 'org'
          and ura.scope_id   = p_organization_id
          and ura.deleted_at is null
          and r.deleted_at   is null
          and r.is_basic     = true
          and r.name         = 'org_owner'
      )
      and not exists (
        select 1 from public.user_permission_overrides upo
        where upo.user_id         = p_user_id
          and upo.organization_id = p_organization_id
          and upo.permission_slug = p.slug
          and upo.effect          = 'revoke'
          and upo.deleted_at      is null
      )

    union

    -- Source M: every active member holds the base bundle (own account,
    -- profile, organization data), with or without a role
    select
      p.slug                    as permission_slug,
      coalesce(p2.slug, p.slug) as permission_slug_exact,
      'role'                    as source_type
    from public.module_access_levels mal
    join public.permissions p on p.slug = mal.permission_slug and p.deleted_at is null
    left join public.permissions p2
      on  p.slug like '%*%'
      and p2.slug not like '%*%'
      and p2.deleted_at is null
      and p2.slug like replace(p.slug, '*', '%')
    where mal.module = '_base'
      and (not p.slug like '%*%' or p2.slug is not null)

    union

    -- Source A: org-scope role assignments
    select
      p.slug                    as permission_slug,
      coalesce(p2.slug, p.slug) as permission_slug_exact,
      'role'                    as source_type
    from public.user_role_assignments ura
    join public.roles            r   on ura.role_id      = r.id
    join public.role_permissions rp  on r.id              = rp.role_id
                                     and rp.allowed       = true
    join public.permissions      p   on rp.permission_id  = p.id
    left join public.permissions p2
      on  p.slug like '%*%'
      and p2.slug not like '%*%'
      and p2.deleted_at is null
      and p2.slug like replace(p.slug, '*', '%')
    where ura.user_id    = p_user_id
      and ura.scope      = 'org'
      and ura.scope_id   = p_organization_id
      and ura.deleted_at is null
      and r.deleted_at   is null
      and rp.deleted_at  is null
      and p.deleted_at   is null
      and (not p.slug like '%*%' or p2.slug is not null)
      and not exists (
        select 1 from public.user_permission_overrides upo
        where upo.user_id        = p_user_id
          and upo.organization_id = p_organization_id
          and (upo.permission_slug = p.slug
               or upo.permission_slug = coalesce(p2.slug, p.slug))
          and upo.effect          = 'revoke'
          and upo.deleted_at      is null
      )

    union

    -- Source B: grant overrides (effect='grant')
    select
      upo.permission_slug                    as permission_slug,
      coalesce(p2.slug, upo.permission_slug) as permission_slug_exact,
      'override'                             as source_type
    from public.user_permission_overrides upo
    left join public.permissions p2
      on  upo.permission_slug like '%*%'
      and p2.slug not like '%*%'
      and p2.deleted_at is null
      and p2.slug like replace(upo.permission_slug, '*', '%')
    where upo.user_id        = p_user_id
      and upo.organization_id = p_organization_id
      and upo.effect          = 'grant'
      and upo.permission_slug is not null
      and upo.deleted_at      is null
      and (not upo.permission_slug like '%*%' or p2.slug is not null)
  ) as base
  order by base.permission_slug_exact,
           (base.permission_slug = base.permission_slug_exact) desc,
           (base.source_type = 'role') desc
  on conflict on constraint user_effective_permissions_unique_v3
  do update set
    compiled_at     = now(),
    source_type     = excluded.source_type,
    permission_slug = excluded.permission_slug;

  -- INSERT 2: branch-scoped permissions (branch_id IS NOT NULL)
  insert into public.user_effective_permissions (
    user_id, organization_id, permission_slug, permission_slug_exact,
    source_type, branch_id, compiled_at
  )
  select distinct on (base.permission_slug_exact, base.branch_id)
    p_user_id, p_organization_id,
    base.permission_slug, base.permission_slug_exact,
    base.source_type, base.branch_id, now()
  from (
    select
      p.slug                    as permission_slug,
      coalesce(p2.slug, p.slug) as permission_slug_exact,
      'role'                    as source_type,
      ura.scope_id              as branch_id
    from public.user_role_assignments ura
    join public.roles            r   on ura.role_id      = r.id
    join public.role_permissions rp  on r.id              = rp.role_id
                                     and rp.allowed       = true
    join public.permissions      p   on rp.permission_id  = p.id
    join public.branches         b   on b.id              = ura.scope_id
                                     and b.deleted_at     is null
    left join public.permissions p2
      on  p.slug like '%*%'
      and p2.slug not like '%*%'
      and p2.deleted_at is null
      and p2.slug like replace(p.slug, '*', '%')
    where ura.user_id         = p_user_id
      and ura.scope           = 'branch'
      and b.organization_id   = p_organization_id
      and ura.deleted_at      is null
      and r.deleted_at        is null
      and rp.deleted_at       is null
      and p.deleted_at        is null
      and (not p.slug like '%*%' or p2.slug is not null)
      and not exists (
        select 1 from public.user_permission_overrides upo
        where upo.user_id        = p_user_id
          and upo.organization_id = p_organization_id
          and (upo.permission_slug = p.slug
               or upo.permission_slug = coalesce(p2.slug, p.slug))
          and upo.effect          = 'revoke'
          and upo.deleted_at      is null
      )
  ) as base
  order by base.permission_slug_exact, base.branch_id,
           (base.permission_slug = base.permission_slug_exact) desc
  on conflict on constraint user_effective_permissions_unique_v3
  do update set
    compiled_at     = now(),
    source_type     = excluded.source_type,
    permission_slug = excluded.permission_slug;

end;
$function$;

CREATE OR REPLACE FUNCTION public.accept_invitation_and_join_org(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_invitation         public.invitations%rowtype;
  v_current_user_id    uuid;
  v_current_email      text;
  v_default_role_id    uuid;
  v_role_count         integer := 0;
  v_ira                record;
BEGIN
  -- ── 1. Authenticate caller ────────────────────────────────────
  v_current_user_id := auth.uid();
  IF v_current_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'NOT_AUTHENTICATED');
  END IF;

  SELECT email INTO v_current_email
    FROM auth.users
    WHERE id = v_current_user_id;

  IF v_current_email IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'USER_NOT_FOUND');
  END IF;

  -- ── 3. Lock and validate invitation ──────────────────────────
  SELECT * INTO v_invitation
    FROM public.invitations
    WHERE token = p_token
      AND deleted_at IS NULL
    FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INVITE_NOT_FOUND');
  END IF;

  IF v_invitation.status != 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INVITE_NOT_PENDING');
  END IF;

  IF v_invitation.expires_at IS NOT NULL AND v_invitation.expires_at < now() THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INVITE_EXPIRED');
  END IF;

  IF lower(v_invitation.email) != lower(v_current_email) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'EMAIL_MISMATCH');
  END IF;

  -- The roles on the invitation were checked against the inviter when they
  -- were added; the invitee holds nothing yet. Turned on only after every
  -- early return above, and off again before the final return.
  PERFORM set_config('app.role_guard_bypass', 'on', true);

  -- ── 4. Ensure public.users row exists ─────────────────────────
  INSERT INTO public.users (id, email, created_at)
    VALUES (v_current_user_id, v_current_email, now())
    ON CONFLICT (id) DO NOTHING;

  IF v_invitation.invited_first_name IS NOT NULL
    OR v_invitation.invited_last_name IS NOT NULL
  THEN
    UPDATE public.users
      SET first_name = coalesce(nullif(first_name, ''), v_invitation.invited_first_name),
          last_name  = coalesce(nullif(last_name,  ''), v_invitation.invited_last_name)
      WHERE id = v_current_user_id;
  END IF;

  -- ── 5. Create / reactivate org membership ─────────────────────
  INSERT INTO public.organization_members (organization_id, user_id, status, joined_at)
    VALUES (v_invitation.organization_id, v_current_user_id, 'active', now())
    ON CONFLICT (organization_id, user_id) DO UPDATE
      SET status     = 'active',
          deleted_at = NULL,
          updated_at = now();

  -- ── 6. No baseline role any more: the base bundle comes from
  --       compile_user_permissions for every active member. ─────────
  -- ── 7. Copy invitation_role_assignments → user_role_assignments ─
  FOR v_ira IN
    SELECT ira.role_id,
           ira.scope,
           CASE ira.scope
             WHEN 'org'    THEN v_invitation.organization_id
             WHEN 'branch' THEN ira.scope_id
           END AS resolved_scope_id,
           r.scope_type
      FROM public.invitation_role_assignments ira
      JOIN public.roles r ON r.id = ira.role_id AND r.deleted_at IS NULL
     WHERE ira.invitation_id = v_invitation.id
  LOOP
    IF v_ira.scope = 'org'    AND v_ira.scope_type NOT IN ('org', 'both')    THEN CONTINUE; END IF;
    IF v_ira.scope = 'branch' AND v_ira.scope_type NOT IN ('branch', 'both') THEN CONTINUE; END IF;
    IF v_ira.scope = 'branch' AND v_ira.resolved_scope_id IS NULL            THEN CONTINUE; END IF;

    INSERT INTO public.user_role_assignments (user_id, role_id, scope, scope_id)
      VALUES (v_current_user_id, v_ira.role_id, v_ira.scope, v_ira.resolved_scope_id)
      ON CONFLICT (user_id, role_id, scope, scope_id) DO UPDATE
        SET deleted_at = NULL;
    v_role_count := v_role_count + 1;
  END LOOP;

  -- An invitation without roles gives the organization's default role
  -- (the "Pracownik" template), when the organization has it.
  IF v_role_count = 0 THEN
    SELECT id INTO v_default_role_id
      FROM public.roles
     WHERE organization_id = v_invitation.organization_id
       AND template_key    = 'employee'
       AND deleted_at IS NULL
     LIMIT 1;
    IF v_default_role_id IS NOT NULL THEN
      INSERT INTO public.user_role_assignments (user_id, role_id, scope, scope_id)
        VALUES (v_current_user_id, v_default_role_id, 'org', v_invitation.organization_id)
        ON CONFLICT (user_id, role_id, scope, scope_id) DO UPDATE
          SET deleted_at = NULL;
    END IF;
  END IF;

  -- ── 8. Update user_preferences ────────────────────────────────
  INSERT INTO public.user_preferences (user_id, organization_id, created_at)
    VALUES (v_current_user_id, v_invitation.organization_id, now())
    ON CONFLICT (user_id) DO UPDATE
      SET organization_id   = v_invitation.organization_id,
          default_branch_id = NULL,
          last_branch_id    = NULL,
          updated_at        = now();

  -- ── 9. Mark invitation accepted ───────────────────────────────
  UPDATE public.invitations
    SET status      = 'accepted',
        accepted_at = now()
    WHERE id = v_invitation.id;

  -- ── 10. Compile permissions ────────────────────────────────────
  PERFORM public.compile_user_permissions(v_current_user_id, v_invitation.organization_id);

  PERFORM set_config('app.role_guard_bypass', 'off', true);

  RETURN jsonb_build_object(
    'success',         true,
    'organization_id', v_invitation.organization_id
  );

EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'accept_invitation_and_join_org failed for user %: % (SQLSTATE %)',
    v_current_user_id, SQLERRM, SQLSTATE;
  RETURN jsonb_build_object('success', false, 'error_code', 'INTERNAL_ERROR', 'sqlstate', SQLSTATE);
END;
$function$;

-- ----------------------------------------------------------------------------
-- 6. Starter roles for every organization
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seed_organization_access(p_org_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_t       record;
  v_role_id uuid;
  v_created integer := 0;
BEGIN
  FOR v_t IN SELECT * FROM public.role_templates ORDER BY sort LOOP
    IF EXISTS (
      SELECT 1 FROM public.roles
      WHERE organization_id = p_org_id AND template_key = v_t.key AND deleted_at IS NULL
    ) THEN
      CONTINUE;
    END IF;

    INSERT INTO public.roles
      (organization_id, name, description, is_basic, scope_type, access, extra_permissions, template_key)
    VALUES
      (p_org_id, v_t.name, v_t.description, false, 'org', v_t.access, v_t.extra_permissions, v_t.key)
    RETURNING id INTO v_role_id;

    PERFORM public.apply_role_access(v_role_id);
    v_created := v_created + 1;
  END LOOP;
  RETURN v_created;
END;
$function$;

REVOKE ALL ON FUNCTION public.seed_organization_access(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_organization_for_current_user(p_name text, p_branch_name text, p_plan_id uuid DEFAULT NULL::uuid, p_name_2 text DEFAULT NULL::text, p_slug text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user_id           uuid;
  v_email             text;
  v_new_org_id        uuid;
  v_new_branch_id     uuid;
  v_branch_number     integer;
  v_org_owner_role_id uuid;
  v_resolved_plan_id  uuid;
  v_org_slug          text;
  v_org_name_2        text;
  v_branch_slug       text;
  v_branch_name       text;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    return jsonb_build_object('success', false, 'error', 'NOT_AUTHENTICATED');
  end if;

  if p_name is null or trim(p_name) = '' then
    return jsonb_build_object('success', false, 'error', 'INVALID_NAME');
  end if;

  -- Idempotency guard (user_role_assignments has no created_at column)
  select ura.scope_id into v_new_org_id
  from public.user_role_assignments ura
  where ura.user_id = v_user_id
    and ura.scope = 'org'
    and ura.deleted_at is null
  limit 1;
  if v_new_org_id is not null then
    return jsonb_build_object(
      'success',         true,
      'organization_id', v_new_org_id,
      'already_existed', true
    );
  end if;

  -- Plan resolution
  if p_plan_id is not null then
    select id into v_resolved_plan_id
    from public.subscription_plans
    where id = p_plan_id and is_active = true
    limit 1;
    if v_resolved_plan_id is null then
      raise notice 'create_organization_for_current_user: plan_id % not found, falling back to free', p_plan_id;
    end if;
  end if;

  if v_resolved_plan_id is null then
    select id into v_resolved_plan_id
    from public.subscription_plans
    where name = 'free' and is_active = true
    limit 1;
  end if;

  if v_resolved_plan_id is null then
    return jsonb_build_object('success', false, 'error', 'NO_VALID_PLAN');
  end if;

  -- Role resolution
  select id into v_org_owner_role_id
  from public.roles
  where name = 'org_owner' and is_basic = true
  limit 1;

  -- Slug: use provided or auto-generate
  v_org_name_2 := nullif(trim(coalesce(p_name_2, '')), '');

  if p_slug is not null and trim(p_slug) != '' then
    v_org_slug := trim(p_slug);
    if exists (
      select 1 from public.organizations
      where slug = v_org_slug and deleted_at is null
    ) then
      return jsonb_build_object('success', false, 'error', 'SLUG_TAKEN');
    end if;
  else
    v_org_slug := lower(regexp_replace(
      trim(p_name || coalesce(' ' || v_org_name_2, '')),
      '[^a-z0-9]+', '-', 'g'
    )) || '-' || substr(gen_random_uuid()::text, 1, 8);
  end if;

  v_branch_name := coalesce(nullif(trim(p_branch_name), ''), 'Main Branch');
  v_branch_slug := lower(regexp_replace(v_branch_name, '[^a-z0-9]+', '-', 'g'));

  -- Ensure public.users row
  select email into v_email from auth.users where id = v_user_id;
  insert into public.users (id, email) values (v_user_id, v_email) on conflict (id) do nothing;

  -- Create organization
  insert into public.organizations (name, name_2, slug, created_by)
  values (trim(p_name), v_org_name_2, v_org_slug, v_user_id)
  returning id into v_new_org_id;

  -- Create org profile with name, name_2, AND slug
  insert into public.organization_profiles (organization_id, name, name_2, slug)
  values (v_new_org_id, trim(p_name), v_org_name_2, v_org_slug)
  on conflict (organization_id) do update
    set name   = excluded.name,
        name_2 = excluded.name_2,
        slug   = excluded.slug;

  -- Add org member (before the branch: numbering it requires membership)
  insert into public.organization_members (user_id, organization_id)
  values (v_user_id, v_new_org_id)
  on conflict (user_id, organization_id) do nothing;

  -- Create default branch, numbered like every other branch
  v_new_branch_id := gen_random_uuid();
  v_branch_number := public.reserve_organization_entity_number(v_new_org_id, 'branch', v_new_branch_id);

  insert into public.branches (id, organization_id, branch_number, name, slug)
  values (v_new_branch_id, v_new_org_id, v_branch_number, v_branch_name, v_branch_slug);

  -- Assign org_owner role
  if v_org_owner_role_id is not null then
    insert into public.user_role_assignments (user_id, role_id, scope, scope_id)
    values (v_user_id, v_org_owner_role_id, 'org', v_new_org_id)
    on conflict (user_id, role_id, scope, scope_id) do nothing;
  end if;

  -- Starter roles (Administrator, Kierownik, Pracownik, ...), after the
  -- founder is the owner, so the grant guard lets them through.
  perform public.seed_organization_access(v_new_org_id);

  -- Create subscription
  insert into public.organization_subscriptions (organization_id, plan_id, status)
  values (v_new_org_id, v_resolved_plan_id, 'active')
  on conflict (organization_id) do nothing;

  -- Compute entitlements + permissions
  perform public.recompute_organization_entitlements(v_new_org_id);
  perform public.compile_user_permissions(v_user_id, v_new_org_id);

  -- Update user_preferences
  insert into public.user_preferences (user_id, organization_id, default_branch_id, last_branch_id)
  values (v_user_id, v_new_org_id, v_new_branch_id, v_new_branch_id)
  on conflict (user_id) do update
    set organization_id   = excluded.organization_id,
        default_branch_id = excluded.default_branch_id,
        last_branch_id    = excluded.last_branch_id;

  return jsonb_build_object(
    'success',         true,
    'organization_id', v_new_org_id,
    'branch_id',       v_new_branch_id
  );
end;
$function$;

-- ----------------------------------------------------------------------------
-- 7. Existing organizations
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_org     record;
  v_rec     record;
  v_role_id uuid;
BEGIN
  -- Portal advisors: the existing "Doradca (portal)" role becomes the
  -- organization's requester role (same permissions, levels from now on).
  UPDATE public.roles r
     SET access = '{"helpdesk":"send"}'::jsonb, template_key = 'requester'
   WHERE r.name = 'Doradca (portal)'
     AND r.is_basic = false
     AND r.deleted_at IS NULL
     AND r.access IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.roles x
       WHERE x.organization_id = r.organization_id AND x.template_key = 'requester' AND x.deleted_at IS NULL
     )
     AND r.id = (
       SELECT min(y.id::text)::uuid FROM public.roles y
       WHERE y.organization_id = r.organization_id AND y.name = 'Doradca (portal)'
         AND y.is_basic = false AND y.deleted_at IS NULL
     );

  FOR v_org IN SELECT id FROM public.organizations WHERE deleted_at IS NULL LOOP
    PERFORM public.seed_organization_access(v_org.id);
  END LOOP;

  FOR v_role_id IN SELECT id FROM public.roles WHERE access IS NOT NULL AND deleted_at IS NULL LOOP
    PERFORM public.apply_role_access(v_role_id);
  END LOOP;

  -- Members whose only role was org_member move to "Pracownik".
  FOR v_rec IN
    SELECT ura.user_id, ura.scope_id AS org_id
    FROM public.user_role_assignments ura
    JOIN public.roles r ON r.id = ura.role_id
    WHERE r.name = 'org_member' AND r.is_basic
      AND ura.scope = 'org' AND ura.deleted_at IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.user_role_assignments o
        JOIN public.roles orr ON orr.id = o.role_id AND orr.deleted_at IS NULL
        LEFT JOIN public.branches b ON b.id = o.scope_id AND o.scope = 'branch'
        WHERE o.user_id = ura.user_id
          AND o.deleted_at IS NULL
          AND o.role_id <> ura.role_id
          AND (CASE o.scope WHEN 'org' THEN o.scope_id ELSE b.organization_id END) = ura.scope_id
      )
  LOOP
    SELECT id INTO v_role_id FROM public.roles
     WHERE organization_id = v_rec.org_id AND template_key = 'employee' AND deleted_at IS NULL
     LIMIT 1;
    IF v_role_id IS NOT NULL THEN
      INSERT INTO public.user_role_assignments (user_id, role_id, scope, scope_id)
      VALUES (v_rec.user_id, v_role_id, 'org', v_rec.org_id)
      ON CONFLICT (user_id, role_id, scope, scope_id) DO UPDATE SET deleted_at = NULL;
    END IF;
  END LOOP;

  -- org_member is no longer handed out.
  UPDATE public.user_role_assignments ura
     SET deleted_at = now()
    FROM public.roles r
   WHERE r.id = ura.role_id AND r.name = 'org_member' AND r.is_basic
     AND ura.deleted_at IS NULL;

  FOR v_rec IN
    SELECT user_id, organization_id FROM public.organization_members
    WHERE status = 'active' AND deleted_at IS NULL
  LOOP
    PERFORM public.compile_user_permissions(v_rec.user_id, v_rec.organization_id);
  END LOOP;
END;
$$;
