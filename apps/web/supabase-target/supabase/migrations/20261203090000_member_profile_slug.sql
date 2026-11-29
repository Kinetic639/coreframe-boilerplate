-- Readable public profile links: /.../members/jan-kowalski instead of the user's UUID.
--
-- Each membership gets a slug made from first + last name, unique within the
-- organization; namesakes get a numeric suffix (jan-kowalski, jan-kowalski-2).
-- The slug is assigned once and does not change when the name changes, so links
-- people shared keep working. UUID links keep working too (the app redirects).
-- A member without a first or last name has no slug until they set one.

ALTER TABLE public.organization_members ADD COLUMN IF NOT EXISTS profile_slug text;

CREATE UNIQUE INDEX IF NOT EXISTS organization_members_org_profile_slug_key
  ON public.organization_members (organization_id, profile_slug)
  WHERE profile_slug IS NOT NULL;

-- "Łukasz Żółć-Nowak" -> "lukasz-zolc-nowak"; NULL when nothing usable is left.
CREATE OR REPLACE FUNCTION public.slugify_person_name(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT nullif(
    btrim(
      left(
        btrim(
          regexp_replace(
            translate(
              lower(coalesce(p_name, '')),
              'ąćęłńóśźżäöüéèêëáàâãåíìîïóòôõúùûýçčďěňřšťůž',
              'acelnoszzaoueeeeaaaaaiiiioooouuuyccdenrstuz'
            ),
            '[^a-z0-9]+', '-', 'g'
          ),
          '-'
        ),
        60
      ),
      '-'
    ),
    ''
  );
$$;

-- A slug from the member's name that no other member of the org uses.
CREATE OR REPLACE FUNCTION public.member_profile_slug_candidate(
  p_org uuid,
  p_user uuid,
  p_first text,
  p_last text
)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  base text := public.slugify_person_name(concat_ws(' ', p_first, p_last));
  candidate text;
  n int := 1;
BEGIN
  IF base IS NULL THEN
    RETURN NULL;
  END IF;

  candidate := base;
  WHILE EXISTS (
    SELECT 1
      FROM public.organization_members
     WHERE organization_id = p_org
       AND profile_slug = candidate
       AND user_id <> p_user
  ) LOOP
    n := n + 1;
    candidate := base || '-' || n;
  END LOOP;

  RETURN candidate;
END;
$$;

REVOKE ALL ON FUNCTION public.member_profile_slug_candidate(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

-- New membership: slug from the user's current name.
CREATE OR REPLACE FUNCTION public.organization_members_assign_profile_slug()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NEW.profile_slug IS NULL THEN
    SELECT public.member_profile_slug_candidate(NEW.organization_id, NEW.user_id, u.first_name, u.last_name)
      INTO NEW.profile_slug
      FROM public.users u
     WHERE u.id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS organization_members_assign_profile_slug ON public.organization_members;
CREATE TRIGGER organization_members_assign_profile_slug
  BEFORE INSERT ON public.organization_members
  FOR EACH ROW EXECUTE FUNCTION public.organization_members_assign_profile_slug();

-- A member who joined without a name gets a slug once they set one.
CREATE OR REPLACE FUNCTION public.users_fill_member_profile_slugs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  m record;
BEGIN
  FOR m IN
    SELECT id, organization_id
      FROM public.organization_members
     WHERE user_id = NEW.id AND profile_slug IS NULL
  LOOP
    UPDATE public.organization_members
       SET profile_slug = public.member_profile_slug_candidate(m.organization_id, NEW.id, NEW.first_name, NEW.last_name)
     WHERE id = m.id;
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS users_fill_member_profile_slugs ON public.users;
CREATE TRIGGER users_fill_member_profile_slugs
  AFTER INSERT OR UPDATE OF first_name, last_name ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.users_fill_member_profile_slugs();

REVOKE ALL ON FUNCTION public.organization_members_assign_profile_slug() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.users_fill_member_profile_slugs() FROM PUBLIC, anon, authenticated;

-- Backfill existing members, oldest first so the earlier member keeps the plain slug.
DO $$
DECLARE
  m record;
BEGIN
  FOR m IN
    SELECT om.id, om.organization_id, om.user_id, u.first_name, u.last_name
      FROM public.organization_members om
      JOIN public.users u ON u.id = om.user_id
     WHERE om.profile_slug IS NULL
     ORDER BY om.created_at, om.id
  LOOP
    UPDATE public.organization_members
       SET profile_slug = public.member_profile_slug_candidate(m.organization_id, m.user_id, m.first_name, m.last_name)
     WHERE id = m.id;
  END LOOP;
END;
$$;

-- Return the slug with the other public profile details.
DROP FUNCTION IF EXISTS public.org_member_profile_details(uuid, uuid[]);

CREATE FUNCTION public.org_member_profile_details(p_org uuid, p_user_ids uuid[])
RETURNS TABLE (
  user_id uuid,
  display_name text,
  phone text,
  job_title text,
  branch_name text,
  joined_at timestamptz,
  profile_slug text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT
    om.user_id,
    nullif(btrim(p.display_name), ''),
    nullif(btrim(p.phone), ''),
    (SELECT pos.name
       FROM public.org_position_assignments a
       JOIN public.org_positions pos ON pos.id = a.position_id AND pos.deleted_at IS NULL
      WHERE a.org_id = p_org AND a.user_id = om.user_id AND a.deleted_at IS NULL
      ORDER BY a.created_at
      LIMIT 1),
    b.name,
    coalesce(om.joined_at, om.created_at),
    om.profile_slug
  FROM public.organization_members om
  LEFT JOIN public.user_preferences p ON p.user_id = om.user_id AND p.deleted_at IS NULL
  LEFT JOIN public.branches b
    ON b.id = p.default_branch_id AND b.organization_id = p_org AND b.deleted_at IS NULL
  WHERE om.organization_id = p_org
    AND om.user_id = ANY (p_user_ids[1:300])
    AND om.status = 'active'
    AND om.deleted_at IS NULL
    AND public.is_org_member(p_org);
$$;

REVOKE ALL ON FUNCTION public.org_member_profile_details(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.org_member_profile_details(uuid, uuid[]) TO authenticated;
