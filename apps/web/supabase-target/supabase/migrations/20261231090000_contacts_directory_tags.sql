-- ============================================================================
-- Contacts list: tags of external contacts (column and filter)
-- ============================================================================
-- External contacts have tags (crm_contacts.tags, 20261228090000). The
-- contacts list now shows them and can be narrowed to them:
--   * every row carries `tags` (employees: always empty),
--   * p_tags: only external contacts that have all of these tags,
--   * `tag_options`: the tags the visible external contacts use, for the
--     filter.
-- Same body as 20261011051553 otherwise. The signature gains p_tags, so the
-- old function is dropped first. SECURITY INVOKER as before: external
-- contacts come through the RLS of crm_contacts.
--
-- Apply by hand in the SQL editor.
-- ============================================================================

DROP FUNCTION IF EXISTS public.contacts_directory(uuid, text, text, boolean, integer, integer, text);

CREATE FUNCTION public.contacts_directory(
  p_org    uuid,
  p_kind   text DEFAULT 'all',      -- 'all' | 'member' | 'external'
  p_search text DEFAULT NULL,
  p_desc   boolean DEFAULT false,
  p_limit  integer DEFAULT 50,
  p_offset integer DEFAULT 0,
  p_key    text DEFAULT NULL,       -- one row: 'member:<user id>' or a contact id
  p_tags   text[] DEFAULT NULL      -- external contacts with all these tags
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $$
  WITH members AS (
    SELECT * FROM public.org_member_directory(p_org)
  ),
  rows AS (
    SELECT
      'member:' || m.user_id::text AS key,
      'member'::text AS kind,
      m.user_id,
      lc.id AS contact_id,
      coalesce(nullif(btrim(concat_ws(' ', m.first_name, m.last_name)), ''), m.email, '') AS display_name,
      m.first_name, m.last_name, m.email,
      coalesce(m.phone, lc.phone) AS phone,
      lc.mobile,
      coalesce(m.job_title, lc.job_title) AS job_title,
      m.branch_id, m.branch_name,
      m.avatar_url, m.avatar_path,
      NULL::text AS visibility_scope,
      NULL::timestamptz AS created_at,
      '{}'::text[] AS tags
    FROM members m
    LEFT JOIN LATERAL (
      SELECT c.id, c.phone, c.mobile, c.job_title
      FROM public.crm_contacts c
      WHERE c.organization_id = p_org AND c.linked_user_id = m.user_id AND c.deleted_at IS NULL
      ORDER BY c.created_at LIMIT 1
    ) lc ON true
    UNION ALL
    SELECT
      c.id::text, 'external', NULL::uuid, c.id,
      c.display_name, c.first_name, c.last_name, c.email, c.phone, c.mobile, c.job_title,
      c.branch_id, b.name,
      NULL::text, c.avatar_storage_path,
      c.visibility_scope, c.created_at,
      coalesce(c.tags, '{}'::text[])
    FROM public.crm_contacts c
    LEFT JOIN public.branches b ON b.id = c.branch_id
    WHERE c.organization_id = p_org
      AND c.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM members m WHERE m.user_id = c.linked_user_id)
  ),
  searched AS (
    SELECT * FROM rows r
    WHERE (p_key IS NULL OR r.key = p_key)
      AND (
        nullif(btrim(coalesce(p_search, '')), '') IS NULL
        OR position(lower(btrim(p_search)) IN lower(concat_ws(' ',
             r.display_name, r.first_name, r.last_name, r.email, r.phone, r.mobile, r.job_title,
             array_to_string(r.tags, ' ')))) > 0
      )
      AND (coalesce(cardinality(p_tags), 0) = 0 OR r.tags @> p_tags)
  ),
  filtered AS (
    SELECT * FROM searched r
    WHERE coalesce(p_kind, 'all') = 'all' OR r.kind = p_kind
  )
  SELECT jsonb_build_object(
    'rows', coalesce((
      SELECT jsonb_agg(to_jsonb(page))
      FROM (
        SELECT * FROM filtered
        ORDER BY
          CASE WHEN p_desc THEN lower(display_name) END DESC,
          CASE WHEN NOT p_desc THEN lower(display_name) END ASC,
          key
        LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
        OFFSET greatest(coalesce(p_offset, 0), 0)
      ) page
    ), '[]'::jsonb),
    'total', (SELECT count(*) FROM filtered),
    'member_count', (SELECT count(*) FROM searched WHERE kind = 'member'),
    'external_count', (SELECT count(*) FROM searched WHERE kind = 'external'),
    'tag_options', coalesce((
      SELECT jsonb_agg(tag ORDER BY lower(tag))
      FROM (SELECT DISTINCT unnest(r.tags) AS tag FROM rows r WHERE r.kind = 'external') t
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.contacts_directory(uuid, text, text, boolean, integer, integer, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contacts_directory(uuid, text, text, boolean, integer, integer, text, text[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
