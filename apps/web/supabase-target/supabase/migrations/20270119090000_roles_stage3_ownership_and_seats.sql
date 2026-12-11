-- ============================================================================
-- Roles, stage 3: ownership transfer, user limit, roles a person may give
-- ============================================================================
-- 1. grantable_roles(org, branch): the roles the caller may give, for the
--    invitation and member screens (same rule as the grant guards).
-- 2. organization_seat_status(org) and check_invitation_seat(org, roles):
--    the plan's organization.max_users limit. Seats are taken by members with
--    the ERP app and by pending invitations that would open it. Requesters
--    (Requests app only) take no seat.
-- 3. transfer_org_ownership(org, new owner, typed name): the owner hands the
--    organization over and keeps access as Administrator.
-- 4. Starter roles can be given in a branch too ("Oddział Gdańsk: Magazynier"):
--    scope_type 'both', except Administrator, which runs the whole organization.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Roles the caller may give
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.grantable_roles(p_org_id uuid, p_branch_id uuid DEFAULT NULL)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_org_member(p_org_id) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT r.id
    FROM public.roles r
    WHERE r.deleted_at IS NULL
      AND (r.organization_id = p_org_id OR (r.organization_id IS NULL AND r.is_basic))
      AND public.caller_can_grant_role(r.id, p_org_id, p_branch_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.grantable_roles(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grantable_roles(uuid, uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. User limit
-- ----------------------------------------------------------------------------
-- Does a role open the ERP app?
CREATE OR REPLACE FUNCTION public.role_opens_erp(p_role_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.roles r
    WHERE r.id = p_role_id AND r.is_basic AND r.name = 'org_owner'
  ) OR EXISTS (
    SELECT 1
    FROM public.role_permissions rp
    JOIN public.permissions p ON p.id = rp.permission_id
    WHERE rp.role_id = p_role_id
      AND rp.deleted_at IS NULL
      AND rp.allowed
      AND p.deleted_at IS NULL
      AND p.slug IN ('app.erp.access', 'app.*', '*')
  );
$function$;

REVOKE ALL ON FUNCTION public.role_opens_erp(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.organization_seat_status(p_org_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_limit   integer;
  v_members integer;
  v_invites integer;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_org_member(p_org_id) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce((oe.limits ->> 'organization.max_users')::integer, -1)
    INTO v_limit
  FROM public.organization_entitlements oe
  WHERE oe.organization_id = p_org_id;
  v_limit := coalesce(v_limit, -1);

  SELECT count(DISTINCT om.user_id) INTO v_members
  FROM public.organization_members om
  WHERE om.organization_id = p_org_id
    AND om.status = 'active'
    AND om.deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.user_effective_permissions uep
      WHERE uep.user_id = om.user_id
        AND uep.organization_id = p_org_id
        AND uep.permission_slug = 'app.erp.access'
    );

  -- A pending invitation without roles gives the employee role, which opens ERP.
  SELECT count(*) INTO v_invites
  FROM public.invitations i
  WHERE i.organization_id = p_org_id
    AND i.status = 'pending'
    AND i.deleted_at IS NULL
    AND (i.expires_at IS NULL OR i.expires_at > now())
    AND (
      NOT EXISTS (SELECT 1 FROM public.invitation_role_assignments ira WHERE ira.invitation_id = i.id)
      OR EXISTS (
        SELECT 1 FROM public.invitation_role_assignments ira
        WHERE ira.invitation_id = i.id AND public.role_opens_erp(ira.role_id)
      )
    );

  RETURN jsonb_build_object(
    'limit', v_limit,
    'members', v_members,
    'pending', v_invites,
    'used', v_members + v_invites
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.organization_seat_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.organization_seat_status(uuid) TO authenticated, service_role;

-- May one more person with these roles join? No roles = the employee role (ERP).
CREATE OR REPLACE FUNCTION public.check_invitation_seat(p_org_id uuid, p_role_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_status jsonb := public.organization_seat_status(p_org_id);
  v_limit  integer := (v_status ->> 'limit')::integer;
  v_used   integer := (v_status ->> 'used')::integer;
  v_erp    boolean;
BEGIN
  v_erp := coalesce(array_length(p_role_ids, 1), 0) = 0
        OR EXISTS (SELECT 1 FROM unnest(p_role_ids) rid WHERE public.role_opens_erp(rid));
  RETURN v_status || jsonb_build_object(
    'erp', v_erp,
    'allowed', NOT v_erp OR v_limit < 0 OR v_used < v_limit
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.check_invitation_seat(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_invitation_seat(uuid, uuid[]) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. Ownership transfer
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.transfer_org_ownership(
  p_org_id uuid,
  p_new_owner_id uuid,
  p_confirm_name text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_caller     uuid := auth.uid();
  v_org_name   text;
  v_owner_role uuid;
  v_admin_role uuid;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  IF NOT public.user_is_org_owner(v_caller, p_org_id) THEN
    RAISE EXCEPTION 'OWNER_ONLY: only the owner can hand over the organization' USING ERRCODE = '42501';
  END IF;

  -- The name people see is the profile's; the organization row's is the fallback.
  SELECT coalesce(nullif(trim(op.name), ''), o.name) INTO v_org_name
  FROM public.organizations o
  LEFT JOIN public.organization_profiles op ON op.organization_id = o.id
  WHERE o.id = p_org_id AND o.deleted_at IS NULL;
  IF v_org_name IS NULL THEN
    RAISE EXCEPTION 'ORG_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF lower(trim(coalesce(p_confirm_name, ''))) <> lower(trim(v_org_name)) THEN
    RAISE EXCEPTION 'CONFIRM_NAME_MISMATCH: the typed name does not match the organization' USING ERRCODE = '22023';
  END IF;

  IF p_new_owner_id IS NULL OR p_new_owner_id = v_caller THEN
    RAISE EXCEPTION 'TRANSFER_TARGET_INVALID: choose another member' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.organization_members om
    WHERE om.organization_id = p_org_id AND om.user_id = p_new_owner_id
      AND om.status = 'active' AND om.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'TRANSFER_TARGET_INVALID: the person is not an active member' USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_owner_role FROM public.roles
  WHERE is_basic AND name = 'org_owner' AND organization_id IS NULL AND deleted_at IS NULL
  LIMIT 1;

  SELECT id INTO v_admin_role FROM public.roles
  WHERE organization_id = p_org_id AND template_key = 'administrator' AND deleted_at IS NULL
  LIMIT 1;

  IF v_owner_role IS NULL OR v_admin_role IS NULL THEN
    RAISE EXCEPTION 'ROLE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- The new owner first, so the organization is never without one.
  INSERT INTO public.user_role_assignments (user_id, role_id, scope, scope_id, deleted_at)
  VALUES (p_new_owner_id, v_owner_role, 'org', p_org_id, NULL)
  ON CONFLICT (user_id, role_id, scope, scope_id) DO UPDATE SET deleted_at = NULL;

  -- The previous owner keeps running the system as Administrator.
  INSERT INTO public.user_role_assignments (user_id, role_id, scope, scope_id, deleted_at)
  VALUES (v_caller, v_admin_role, 'org', p_org_id, NULL)
  ON CONFLICT (user_id, role_id, scope, scope_id) DO UPDATE SET deleted_at = NULL;

  UPDATE public.user_role_assignments
     SET deleted_at = now()
   WHERE user_id = v_caller AND role_id = v_owner_role
     AND scope = 'org' AND scope_id = p_org_id AND deleted_at IS NULL;

  PERFORM public.compile_user_permissions(p_new_owner_id, p_org_id);
  PERFORM public.compile_user_permissions(v_caller, p_org_id);

  RETURN jsonb_build_object('new_owner_id', p_new_owner_id, 'previous_owner_id', v_caller);
END;
$function$;

REVOKE ALL ON FUNCTION public.transfer_org_ownership(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_org_ownership(uuid, uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Starter roles in branches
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
      (p_org_id, v_t.name, v_t.description, false,
       CASE WHEN v_t.key = 'administrator' THEN 'org' ELSE 'both' END,
       v_t.access, v_t.extra_permissions, v_t.key)
    RETURNING id INTO v_role_id;

    PERFORM public.apply_role_access(v_role_id);
    v_created := v_created + 1;
  END LOOP;
  RETURN v_created;
END;
$function$;

REVOKE ALL ON FUNCTION public.seed_organization_access(uuid) FROM PUBLIC, anon, authenticated;

-- scope_type is normally immutable; widening 'org' to 'both' keeps every
-- existing assignment valid, so the guard is switched off for this one update.
ALTER TABLE public.roles DISABLE TRIGGER roles_protect_immutable_columns;
UPDATE public.roles
   SET scope_type = 'both'
 WHERE template_key IS NOT NULL
   AND template_key <> 'administrator'
   AND scope_type = 'org'
   AND deleted_at IS NULL;
ALTER TABLE public.roles ENABLE TRIGGER roles_protect_immutable_columns;

-- ----------------------------------------------------------------------------
-- 5. Who to ask for access
-- ----------------------------------------------------------------------------
-- The owners' names, for the "no access" page: any member may see who can
-- give them access, even without members.read.
CREATE OR REPLACE FUNCTION public.organization_access_contacts(p_org_id uuid)
 RETURNS TABLE (user_id uuid, display_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_org_member(p_org_id) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT u.id,
           coalesce(nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''), u.email)::text
    FROM public.user_role_assignments ura
    JOIN public.roles r ON r.id = ura.role_id
    JOIN public.users u ON u.id = ura.user_id
    WHERE ura.scope = 'org'
      AND ura.scope_id = p_org_id
      AND ura.deleted_at IS NULL
      AND r.is_basic AND r.name = 'org_owner' AND r.deleted_at IS NULL
    ORDER BY 2;
END;
$function$;

REVOKE ALL ON FUNCTION public.organization_access_contacts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.organization_access_contacts(uuid) TO authenticated, service_role;
