-- ---------------------------------------------------------------------------
-- Rich text media: images and files pasted, dropped or picked in any text
-- editor (notes, descriptions, comments). Private bucket, one folder per
-- organization: <organization id>/<yyyy-mm>/<uuid>-<file name>. Members of the
-- organization upload into its folder and read from it; the app serves the
-- files through /api/rich-text-media/<path>, which signs a short-lived link
-- as the signed-in user. Additive only.
-- ---------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'rich-text-media', 'rich-text-media', false, 15728640,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'application/pdf',
        'text/plain', 'text/csv', 'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/zip']
)
ON CONFLICT (id) DO NOTHING;

-- The first folder of a path, as an organization id (NULL when it is not a uuid).
CREATE OR REPLACE FUNCTION public.rich_text_media_org(p_name text)
 RETURNS uuid
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN (storage.foldername(p_name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN ((storage.foldername(p_name))[1])::uuid
    ELSE NULL
  END;
$function$;

REVOKE EXECUTE ON FUNCTION public.rich_text_media_org(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rich_text_media_org(text) TO authenticated, service_role;

DROP POLICY IF EXISTS rich_text_media_insert ON storage.objects;
CREATE POLICY rich_text_media_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'rich-text-media'
    AND public.rich_text_media_org(name) IS NOT NULL
    AND public.is_org_member(public.rich_text_media_org(name))
  );

DROP POLICY IF EXISTS rich_text_media_select ON storage.objects;
CREATE POLICY rich_text_media_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'rich-text-media'
    AND public.rich_text_media_org(name) IS NOT NULL
    AND public.is_org_member(public.rich_text_media_org(name))
  );
