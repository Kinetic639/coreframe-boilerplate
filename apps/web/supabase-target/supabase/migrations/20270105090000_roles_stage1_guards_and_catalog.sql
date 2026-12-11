-- ============================================================================
-- Roles and permissions, stage 1: guards and an always-current catalog
-- ============================================================================
-- 1. The owner always holds the whole catalog.
--    compile_user_permissions gives an active org_owner every live, concrete
--    permission except the platform's own (category 'superadmin'), instead of
--    relying on wildcards. Before this, a permission whose category did not
--    match a wildcard (branch.roles.manage vs branches.*) never reached owners.
--
-- 2. A changed catalog reaches people at once.
--    Statement triggers on public.permissions recompile everyone the change
--    touches: owners, and holders of a role that lists the permission or a
--    wildcard matching it. Before this, a migration that added a permission had
--    to recompile by hand, and 9 of 15 did not.
--
-- 3. Nobody grants more than they hold.
--    * Only an owner assigns org_owner (the first owner of a fresh
--      organization is let through for create_organization_for_current_user).
--    * Assigning any other role, putting a role on an invitation, or adding a
--      permission to a role requires the caller to hold every concrete
--      permission involved: org-wide for organization scope, org-wide or in
--      that branch for branch scope. Owners pass.
--    * Organization roles never carry platform (superadmin) permissions.
--    Calls without a signed-in user (service role, migrations) and trusted
--    functions that set app.role_guard_bypass are not checked.
--
-- 4. An organization always keeps an owner.
--    The last active owner cannot lose the org_owner role, be deactivated or
--    be removed from the organization.
--
-- 5. set_role_permissions(role, slugs): saves a role's permission list as a
--    difference in one call and recompiles each holder once, instead of a
--    delete-all and insert-all that recompiled every holder once per row.
--
-- 6. accept_invitation_and_join_org: runs with the guard bypass (the inviter
--    was checked when the invitation was made) and logs the real error before
--    answering INTERNAL_ERROR, with the SQLSTATE in the answer.
--
-- Additive: no table or column is dropped; existing assignments stay as they
-- are (the guards check new grants only).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Helpers
-- ----------------------------------------------------------------------------

-- True when the role checks do not apply: no signed-in user (service role,
-- migrations, cron) or a trusted function switched them off for its own
-- transaction.
CREATE OR REPLACE FUNCTION public.role_guard_bypassed()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT auth.uid() IS NULL
      OR coalesce(current_setting('app.role_guard_bypass', true), '') = 'on';
$function$;

-- Is p_user an active owner of p_org?
CREATE OR REPLACE FUNCTION public.user_is_org_owner(p_user_id uuid, p_org_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_role_assignments ura
    JOIN public.roles r ON r.id = ura.role_id
    JOIN public.organization_members om
      ON om.user_id = ura.user_id
     AND om.organization_id = ura.scope_id
     AND om.status = 'active'
     AND om.deleted_at IS NULL
    WHERE ura.user_id    = p_user_id
      AND ura.scope      = 'org'
      AND ura.scope_id   = p_org_id
      AND ura.deleted_at IS NULL
      AND r.deleted_at   IS NULL
      AND r.is_basic     = true
      AND r.name         = 'org_owner'
  );
$function$;

-- Concrete permissions a permission row stands for: itself, or for a wildcard
-- every live concrete permission it matches (the compiler's expansion).
CREATE OR REPLACE FUNCTION public.permission_concrete_slugs(p_permission_id uuid)
 RETURNS SETOF text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(p2.slug, p.slug)
  FROM public.permissions p
  LEFT JOIN public.permissions p2
    ON  p.slug LIKE '%*%'
    AND p2.slug NOT LIKE '%*%'
    AND p2.deleted_at IS NULL
    AND p2.slug LIKE replace(p.slug, '*', '%')
  WHERE p.id = p_permission_id
    AND p.deleted_at IS NULL
    AND (p.slug NOT LIKE '%*%' OR p2.slug IS NOT NULL);
$function$;

-- Does the signed-in user hold p_slug in p_org? With p_branch_id NULL only an
-- organization-wide grant counts; with a branch, a grant for that branch too.
CREATE OR REPLACE FUNCTION public.caller_holds_permission(p_org_id uuid, p_branch_id uuid, p_slug text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_effective_permissions uep
    WHERE uep.user_id               = auth.uid()
      AND uep.organization_id       = p_org_id
      AND uep.permission_slug_exact = p_slug
      AND (uep.branch_id IS NULL OR (p_branch_id IS NOT NULL AND uep.branch_id = p_branch_id))
  );
$function$;

-- May the signed-in user hand out p_role_id in p_org (p_branch_id NULL =
-- organization-wide)? Owners may hand out any role; org_owner only owners;
-- any other role only by someone who holds all of its permissions there.
CREATE OR REPLACE FUNCTION public.caller_can_grant_role(p_role_id uuid, p_org_id uuid, p_branch_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role public.roles%rowtype;
BEGIN
  IF public.role_guard_bypassed() THEN
    RETURN true;
  END IF;

  SELECT * INTO v_role FROM public.roles WHERE id = p_role_id AND deleted_at IS NULL;
  IF NOT FOUND OR p_org_id IS NULL THEN
    RETURN false;
  END IF;

  -- A role of another organization is never grantable here.
  IF v_role.organization_id IS NOT NULL AND v_role.organization_id <> p_org_id THEN
    RETURN false;
  END IF;

  IF public.user_is_org_owner(auth.uid(), p_org_id) THEN
    RETURN true;
  END IF;

  IF v_role.is_basic AND v_role.name = 'org_owner' THEN
    RETURN false;
  END IF;

  RETURN NOT EXISTS (
    SELECT 1
    FROM public.role_permissions rp
    CROSS JOIN LATERAL public.permission_concrete_slugs(rp.permission_id) AS s(slug)
    WHERE rp.role_id    = p_role_id
      AND rp.allowed    = true
      AND rp.deleted_at IS NULL
      AND NOT public.caller_holds_permission(p_org_id, p_branch_id, s.slug)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.user_is_org_owner(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.permission_concrete_slugs(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.caller_holds_permission(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.caller_can_grant_role(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_is_org_owner(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.permission_concrete_slugs(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.caller_holds_permission(uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.caller_can_grant_role(uuid, uuid, uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 1. Compiler: owners hold the whole catalog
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

-- ----------------------------------------------------------------------------
-- 2. Recompile when the catalog changes
-- ----------------------------------------------------------------------------

-- Recompile every (user, organization) the given permission slugs reach:
-- owners, and holders of a role listing one of the slugs or a wildcard that
-- matches one.
CREATE OR REPLACE FUNCTION public.recompile_for_permission_slugs(p_slugs text[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_rec   record;
  v_count integer := 0;
BEGIN
  IF p_slugs IS NULL OR cardinality(p_slugs) = 0 THEN
    RETURN 0;
  END IF;

  FOR v_rec IN
    SELECT DISTINCT
      ura.user_id,
      CASE ura.scope WHEN 'org' THEN ura.scope_id ELSE b.organization_id END AS org_id
    FROM public.user_role_assignments ura
    JOIN public.roles r ON r.id = ura.role_id AND r.deleted_at IS NULL
    LEFT JOIN public.branches b ON ura.scope = 'branch' AND b.id = ura.scope_id
    WHERE ura.deleted_at IS NULL
      AND (
        (r.is_basic AND r.name = 'org_owner')
        OR EXISTS (
          SELECT 1
          FROM public.role_permissions rp
          JOIN public.permissions p ON p.id = rp.permission_id
          WHERE rp.role_id = r.id
            AND rp.deleted_at IS NULL
            AND (
              p.slug = ANY (p_slugs)
              OR (p.slug LIKE '%*%' AND EXISTS (
                SELECT 1 FROM unnest(p_slugs) s(slug) WHERE s.slug LIKE replace(p.slug, '*', '%')
              ))
            )
        )
      )
  LOOP
    IF v_rec.org_id IS NOT NULL THEN
      PERFORM public.compile_user_permissions(v_rec.user_id, v_rec.org_id);
      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.recompile_for_permission_slugs(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recompile_for_permission_slugs(text[]) TO service_role;

CREATE OR REPLACE FUNCTION public.trigger_recompile_on_permission_catalog()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_slugs text[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(DISTINCT n.slug) INTO v_slugs FROM new_rows n;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(DISTINCT o.slug) INTO v_slugs FROM old_rows o;
  ELSE
    -- Only changes that alter what a slug grants: the slug itself, or
    -- soft-delete / restore. Label and description edits recompile nothing.
    SELECT array_agg(DISTINCT s) INTO v_slugs
    FROM (
      SELECT o.slug AS s
      FROM old_rows o JOIN new_rows n ON n.id = o.id
      WHERE o.slug IS DISTINCT FROM n.slug
         OR o.deleted_at IS DISTINCT FROM n.deleted_at
         OR o.category IS DISTINCT FROM n.category
      UNION
      SELECT n.slug
      FROM old_rows o JOIN new_rows n ON n.id = o.id
      WHERE o.slug IS DISTINCT FROM n.slug
         OR o.deleted_at IS DISTINCT FROM n.deleted_at
         OR o.category IS DISTINCT FROM n.category
    ) x;
  END IF;

  PERFORM public.recompile_for_permission_slugs(v_slugs);
  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS permissions_recompile_after_insert ON public.permissions;
DROP TRIGGER IF EXISTS permissions_recompile_after_update ON public.permissions;
DROP TRIGGER IF EXISTS permissions_recompile_after_delete ON public.permissions;

CREATE TRIGGER permissions_recompile_after_insert
  AFTER INSERT ON public.permissions
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trigger_recompile_on_permission_catalog();

CREATE TRIGGER permissions_recompile_after_update
  AFTER UPDATE ON public.permissions
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trigger_recompile_on_permission_catalog();

CREATE TRIGGER permissions_recompile_after_delete
  AFTER DELETE ON public.permissions
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trigger_recompile_on_permission_catalog();

-- ----------------------------------------------------------------------------
-- 3. Grant guards
-- ----------------------------------------------------------------------------

-- Role assignments: a new or revived assignment is checked against the caller.
CREATE OR REPLACE FUNCTION public.guard_role_assignment_grant()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_org_id    uuid;
  v_branch_id uuid;
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  -- An update that leaves an active assignment as it was grants nothing new.
  IF TG_OP = 'UPDATE'
     AND OLD.deleted_at IS NULL
     AND OLD.role_id  = NEW.role_id
     AND OLD.scope    = NEW.scope
     AND OLD.scope_id = NEW.scope_id
     AND OLD.user_id  = NEW.user_id THEN
    RETURN NEW;
  END IF;

  IF public.role_guard_bypassed() THEN
    RETURN NEW;
  END IF;

  IF NEW.scope = 'org' THEN
    v_org_id := NEW.scope_id;
  ELSE
    SELECT organization_id INTO v_org_id FROM public.branches WHERE id = NEW.scope_id;
    v_branch_id := NEW.scope_id;
  END IF;

  -- The founder of a brand-new organization becomes its first owner.
  IF NEW.scope = 'org'
     AND NEW.user_id = auth.uid()
     AND EXISTS (
       SELECT 1 FROM public.roles r
       WHERE r.id = NEW.role_id AND r.is_basic AND r.name = 'org_owner'
     )
     AND EXISTS (
       SELECT 1 FROM public.organizations o
       WHERE o.id = v_org_id AND o.created_by = auth.uid()
     )
     AND NOT EXISTS (
       SELECT 1
       FROM public.user_role_assignments ura
       JOIN public.roles r ON r.id = ura.role_id
       WHERE ura.scope = 'org'
         AND ura.scope_id = v_org_id
         AND ura.deleted_at IS NULL
         AND r.is_basic AND r.name = 'org_owner'
     ) THEN
    RETURN NEW;
  END IF;

  IF NOT public.caller_can_grant_role(NEW.role_id, v_org_id, v_branch_id) THEN
    RAISE EXCEPTION 'ROLE_GRANT_NOT_ALLOWED: this role gives more than you hold, or only an owner may grant it'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS guard_role_assignment_grant ON public.user_role_assignments;
CREATE TRIGGER guard_role_assignment_grant
  BEFORE INSERT OR UPDATE ON public.user_role_assignments
  FOR EACH ROW EXECUTE FUNCTION public.guard_role_assignment_grant();

-- Invitations: the roles put on an invitation are checked against the inviter.
CREATE OR REPLACE FUNCTION public.guard_invitation_role_grant()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_org_id    uuid;
  v_branch_id uuid;
BEGIN
  IF public.role_guard_bypassed() THEN
    RETURN NEW;
  END IF;

  SELECT organization_id INTO v_org_id FROM public.invitations WHERE id = NEW.invitation_id;
  IF NEW.scope = 'branch' THEN
    v_branch_id := NEW.scope_id;
    IF NOT EXISTS (
      SELECT 1 FROM public.branches b WHERE b.id = NEW.scope_id AND b.organization_id = v_org_id
    ) THEN
      RAISE EXCEPTION 'ROLE_GRANT_NOT_ALLOWED: branch is not in this organization'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NOT public.caller_can_grant_role(NEW.role_id, v_org_id, v_branch_id) THEN
    RAISE EXCEPTION 'ROLE_GRANT_NOT_ALLOWED: this role gives more than you hold, or only an owner may grant it'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS guard_invitation_role_grant ON public.invitation_role_assignments;
CREATE TRIGGER guard_invitation_role_grant
  BEFORE INSERT OR UPDATE ON public.invitation_role_assignments
  FOR EACH ROW EXECUTE FUNCTION public.guard_invitation_role_grant();

-- Role definitions: a permission added to an organization role must be held
-- by the person adding it, and is never a platform permission.
CREATE OR REPLACE FUNCTION public.guard_role_permission_grant()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role public.roles%rowtype;
BEGIN
  IF NEW.deleted_at IS NOT NULL OR NEW.allowed IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.deleted_at IS NULL
     AND OLD.allowed IS TRUE
     AND OLD.permission_id = NEW.permission_id
     AND OLD.role_id = NEW.role_id THEN
    RETURN NEW;
  END IF;

  IF public.role_guard_bypassed() THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_role FROM public.roles WHERE id = NEW.role_id;
  IF NOT FOUND OR v_role.organization_id IS NULL THEN
    -- System roles change only through migrations (bypassed above).
    RAISE EXCEPTION 'ROLE_GRANT_NOT_ALLOWED: system roles cannot be changed'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.permissions p
    WHERE p.id = NEW.permission_id
      AND (p.category = 'superadmin' OR p.slug LIKE 'superadmin.%')
  ) THEN
    RAISE EXCEPTION 'ROLE_GRANT_NOT_ALLOWED: platform permissions cannot be given to an organization role'
      USING ERRCODE = '42501';
  END IF;

  IF public.user_is_org_owner(auth.uid(), v_role.organization_id) THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.permission_concrete_slugs(NEW.permission_id) AS s(slug)
    WHERE NOT public.caller_holds_permission(v_role.organization_id, NULL, s.slug)
  ) THEN
    RAISE EXCEPTION 'ROLE_GRANT_NOT_ALLOWED: you cannot give a role a permission you do not hold'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS guard_role_permission_grant ON public.role_permissions;
CREATE TRIGGER guard_role_permission_grant
  BEFORE INSERT OR UPDATE ON public.role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.guard_role_permission_grant();

-- ----------------------------------------------------------------------------
-- 4. The last owner stays
-- ----------------------------------------------------------------------------

-- Would removing p_user_id's ownership leave p_org without an active owner?
CREATE OR REPLACE FUNCTION public.is_last_org_owner(p_user_id uuid, p_org_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT public.user_is_org_owner(p_user_id, p_org_id)
     AND NOT EXISTS (
       SELECT 1
       FROM public.user_role_assignments ura
       JOIN public.roles r ON r.id = ura.role_id
       JOIN public.organization_members om
         ON om.user_id = ura.user_id
        AND om.organization_id = ura.scope_id
        AND om.status = 'active'
        AND om.deleted_at IS NULL
       WHERE ura.scope      = 'org'
         AND ura.scope_id   = p_org_id
         AND ura.user_id   <> p_user_id
         AND ura.deleted_at IS NULL
         AND r.deleted_at   IS NULL
         AND r.is_basic     = true
         AND r.name         = 'org_owner'
     );
$function$;

REVOKE ALL ON FUNCTION public.is_last_org_owner(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_last_org_owner(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guard_last_owner_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public.role_guard_bypassed() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- Only an active organization-wide org_owner assignment that stops being one.
  IF OLD.deleted_at IS NOT NULL OR OLD.scope <> 'org' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.roles r
    WHERE r.id = OLD.role_id AND r.is_basic AND r.name = 'org_owner'
  ) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.deleted_at IS NULL
     AND NEW.role_id  = OLD.role_id
     AND NEW.scope    = OLD.scope
     AND NEW.scope_id = OLD.scope_id
     AND NEW.user_id  = OLD.user_id THEN
    RETURN NEW;
  END IF;

  IF public.is_last_org_owner(OLD.user_id, OLD.scope_id) THEN
    RAISE EXCEPTION 'LAST_OWNER: the organization needs at least one owner'
      USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

DROP TRIGGER IF EXISTS guard_last_owner_assignment ON public.user_role_assignments;
CREATE TRIGGER guard_last_owner_assignment
  BEFORE UPDATE OR DELETE ON public.user_role_assignments
  FOR EACH ROW EXECUTE FUNCTION public.guard_last_owner_assignment();

CREATE OR REPLACE FUNCTION public.guard_last_owner_membership()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public.role_guard_bypassed() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF OLD.status <> 'active' OR OLD.deleted_at IS NOT NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.status = 'active'
     AND NEW.deleted_at IS NULL
     AND NEW.user_id = OLD.user_id
     AND NEW.organization_id = OLD.organization_id THEN
    RETURN NEW;
  END IF;

  IF public.is_last_org_owner(OLD.user_id, OLD.organization_id) THEN
    RAISE EXCEPTION 'LAST_OWNER: the organization needs at least one owner'
      USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

DROP TRIGGER IF EXISTS guard_last_owner_membership ON public.organization_members;
CREATE TRIGGER guard_last_owner_membership
  BEFORE UPDATE OR DELETE ON public.organization_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_last_owner_membership();

-- ----------------------------------------------------------------------------
-- 5. Save a role's permissions as a difference
-- ----------------------------------------------------------------------------

-- The per-row compile trigger on role_permissions steps aside while
-- set_role_permissions works; it recompiles each holder once at the end.
CREATE OR REPLACE FUNCTION public.trigger_compile_on_role_permission()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role_id uuid;
  v_rec     record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_role_id := OLD.role_id;
  ELSE
    v_role_id := NEW.role_id;
  END IF;

  IF coalesce(current_setting('app.defer_role_compile', true), '') = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  FOR v_rec IN
    SELECT DISTINCT
      ura.user_id,
      CASE ura.scope
        WHEN 'org'    THEN ura.scope_id
        ELSE b.organization_id
      END AS org_id
    FROM public.user_role_assignments ura
    LEFT JOIN public.branches b
           ON b.id = ura.scope_id AND ura.scope = 'branch'
    WHERE ura.role_id    = v_role_id
      AND ura.deleted_at IS NULL
  LOOP
    IF v_rec.org_id IS NOT NULL THEN
      PERFORM public.compile_user_permissions(v_rec.user_id, v_rec.org_id);
    END IF;
  END LOOP;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

-- Replace the permissions of an organization role with p_slugs. Unknown slugs
-- are refused; guards on role_permissions still apply to every added row.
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
  v_added   integer := 0;
  v_removed integer := 0;
  v_rec     record;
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

REVOKE ALL ON FUNCTION public.set_role_permissions(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_role_permissions(uuid, text[]) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Accepting an invitation: trusted, and failures are logged
-- ----------------------------------------------------------------------------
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
  v_org_member_role_id uuid;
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

  -- ── 2. Resolve org_member role dynamically ────────────────────
  SELECT id INTO v_org_member_role_id
    FROM public.roles
    WHERE name     = 'org_member'
      AND is_basic = true
      AND deleted_at IS NULL
    LIMIT 1;

  IF v_org_member_role_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INTERNAL_ERROR');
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

  -- ── 6. Assign org_member baseline role ────────────────────────
  INSERT INTO public.user_role_assignments (user_id, role_id, scope, scope_id)
    VALUES (v_current_user_id, v_org_member_role_id, 'org', v_invitation.organization_id)
    ON CONFLICT (user_id, role_id, scope, scope_id) DO UPDATE
      SET deleted_at = NULL;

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
  END LOOP;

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
-- 7. Bring everyone up to date once
-- ----------------------------------------------------------------------------
-- Owners gain the permissions their wildcards missed (branch.roles.manage).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT om.user_id, om.organization_id
    FROM public.organization_members om
    WHERE om.status = 'active' AND om.deleted_at IS NULL
  LOOP
    PERFORM public.compile_user_permissions(r.user_id, r.organization_id);
  END LOOP;
END $$;
