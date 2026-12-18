-- ============================================================================
-- Ambra admin badge on avatars
-- ============================================================================
-- Every signed-in user sees a small Ambra badge on the avatar of a platform
-- admin (admin_entitlements.enabled), wherever an avatar is shown. An admin
-- can hide their own badge in the Admin Panel (show_badge).
--
-- RLS on admin_entitlements lets a user read only their own row, so the list
-- of admins with a visible badge comes from platform_admin_user_ids(): user
-- ids only, no other column. Admins are a handful of Ambra staff, so the app
-- loads the whole list once per page load. Only service_role writes the
-- table; the admin changes show_badge through the function below, which
-- touches nothing else.
-- ============================================================================

ALTER TABLE public.admin_entitlements
  ADD COLUMN IF NOT EXISTS show_badge boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.admin_entitlements.show_badge IS
  'Show the Ambra admin badge on this admin''s avatar (set by the admin in the Admin Panel)';

CREATE OR REPLACE FUNCTION public.platform_admin_user_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT e.user_id
  FROM public.admin_entitlements e
  WHERE e.enabled
    AND e.show_badge
    AND (SELECT auth.uid()) IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION public.platform_admin_user_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_user_ids() TO authenticated;

CREATE OR REPLACE FUNCTION public.set_platform_admin_badge_visible(p_visible boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL OR p_visible IS NULL THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;

  UPDATE public.admin_entitlements
  SET show_badge = p_visible, updated_at = now()
  WHERE user_id = v_uid AND enabled;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;

  RETURN p_visible;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_platform_admin_badge_visible(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_platform_admin_badge_visible(boolean) TO authenticated;
