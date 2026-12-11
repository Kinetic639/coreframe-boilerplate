-- =============================================================================
-- Roles stage 5: clean-up
-- =============================================================================
-- 1. Per-person exceptions (user_permission_overrides) are gone: access always
--    comes from roles. The table was empty and had no screen in the app.
-- 2. role_permissions.allowed is gone: every row was "allowed", the compiler
--    already used only rows that exist.
-- 3. The planning copy of the permission check (_planning_user_has_permission)
--    is gone; user_has_effective_permission is the one check for a given user.
-- Functions that mentioned these are redefined first, the objects dropped last.
-- =============================================================================

-- 1. Compiler without overrides and without "allowed" -------------------------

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
  --   Source M: the base bundle of every member
  --   Source A: org-scope role assignments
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
  ) as base
  order by base.permission_slug_exact,
           (base.permission_slug = base.permission_slug_exact) desc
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

-- 2. Other functions: drop the mentions in place -------------------------------
-- Each pattern must match, so a function that changed since is caught here
-- instead of silently left behind.

CREATE OR REPLACE FUNCTION pg_temp.stage5_patch(p_fn text, p_edits text[])
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_def text;
  v_new text;
  i     integer;
BEGIN
  IF to_regprocedure(p_fn) IS NULL THEN
    RETURN;
  END IF;
  v_def := pg_get_functiondef(to_regprocedure(p_fn));
  v_new := v_def;
  FOR i IN 1 .. array_length(p_edits, 1) / 2 LOOP
    IF v_new !~ p_edits[2 * i - 1] THEN
      RAISE EXCEPTION 'stage 5: % no longer matches %', p_fn, p_edits[2 * i - 1];
    END IF;
    v_new := regexp_replace(v_new, p_edits[2 * i - 1], p_edits[2 * i], 'g');
  END LOOP;
  EXECUTE v_new;
END;
$$;

SELECT pg_temp.stage5_patch('public.caller_can_grant_role(uuid,uuid,uuid)', ARRAY[
  '\s+AND rp\.allowed\s*=\s*true', '']);

SELECT pg_temp.stage5_patch('public.role_opens_erp(uuid)', ARRAY[
  '\s+AND rp\.allowed\M', '']);

SELECT pg_temp.stage5_patch('public.write_role_permissions(uuid,text[])', ARRAY[
  '\(role_id, permission_id, allowed, deleted_at\)', '(role_id, permission_id, deleted_at)',
  'SELECT p_role_id, p\.id, true, NULL', 'SELECT p_role_id, p.id, NULL',
  '\s+AND rp\.allowed\M', '',
  'SET allowed = true, deleted_at = NULL', 'SET deleted_at = NULL']);

SELECT pg_temp.stage5_patch('public.guard_role_permission_grant()', ARRAY[
  ' OR NEW\.allowed IS NOT TRUE', '',
  '\s+AND OLD\.allowed IS TRUE', '']);

SELECT pg_temp.stage5_patch('public.admin_purge_protected_counts()', ARRAY[
  '\s*''user_permission_overrides'',\s*\(SELECT count\(\*\) FROM public\.user_permission_overrides\),', '']);

-- The calendar feed runs without a signed-in user, so it asks for that user.
SELECT pg_temp.stage5_patch('public.planning_calendar_feed(text)', ARRAY[
  'public\._planning_user_has_permission\(v_feed\.organization_id, v_feed\.user_id, ',
  'public.user_has_effective_permission(v_feed.user_id, v_feed.organization_id, ']);

-- 3. Drop ----------------------------------------------------------------------

DROP TABLE IF EXISTS public.user_permission_overrides CASCADE;
DROP FUNCTION IF EXISTS public.update_user_permission_overrides_updated_at();
DROP FUNCTION IF EXISTS public.trigger_compile_on_override();
DROP FUNCTION IF EXISTS public.validate_permission_slug_on_override();

ALTER TABLE public.role_permissions DROP COLUMN IF EXISTS allowed;

DROP FUNCTION IF EXISTS public._planning_user_has_permission(uuid, uuid, text);
