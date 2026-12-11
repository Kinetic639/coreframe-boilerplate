-- Notatki: własny numer notatki (NT-000001), jak zadania (PT-) i zgłoszenia (HD-).
--
-- * planning_notes.note_number: nadawany przy tworzeniu z licznika organizacji
--   (organization_counters, klucz 'planning.note'), niezmienny, unikalny w organizacji.
-- * Istniejące notatki dostają numery w kolejności utworzenia; licznik startuje za nimi.
-- * planning_start_notes() zwraca też numer (zmienia się typ wyniku, więc DROP + CREATE).

ALTER TABLE public.planning_notes ADD COLUMN IF NOT EXISTS note_number text;

WITH numbered AS (
  SELECT id,
         row_number() OVER (PARTITION BY organization_id ORDER BY created_at, id) AS n
  FROM public.planning_notes
  WHERE note_number IS NULL
)
UPDATE public.planning_notes p
SET note_number = 'NT-' || lpad(numbered.n::text, 6, '0')
FROM numbered
WHERE p.id = numbered.id;

INSERT INTO public.organization_counters (organization_id, counter_key, next_value)
SELECT organization_id, 'planning.note',
       COALESCE(MAX(NULLIF(substring(note_number FROM '(\d+)$'), '')::bigint), 0) + 1
FROM public.planning_notes
WHERE note_number IS NOT NULL
GROUP BY organization_id
ON CONFLICT (organization_id, counter_key) DO UPDATE
  SET next_value = GREATEST(public.organization_counters.next_value, EXCLUDED.next_value),
      updated_at = now();

CREATE OR REPLACE FUNCTION public.planning_notes_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.note_number := 'NT-' || lpad(
      public.next_organization_counter(NEW.organization_id, 'planning.note')::text, 6, '0');
  ELSE
    NEW.note_number := OLD.note_number;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.planning_notes_number() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS planning_notes_number ON public.planning_notes;
CREATE TRIGGER planning_notes_number
  BEFORE INSERT OR UPDATE ON public.planning_notes
  FOR EACH ROW EXECUTE FUNCTION public.planning_notes_number();

ALTER TABLE public.planning_notes ALTER COLUMN note_number SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS planning_notes_org_note_number_unique
  ON public.planning_notes (organization_id, note_number);

-- Wyszukiwarka (Ctrl+K) szuka po numerze, tytule i tekście notatki.
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE INDEX IF NOT EXISTS planning_notes_search_trgm
  ON public.planning_notes
  USING gin ((note_number || ' ' || title || ' ' || content_text) extensions.gin_trgm_ops)
  WHERE deleted_at IS NULL;

DROP FUNCTION IF EXISTS public.planning_start_notes(uuid, uuid);
CREATE FUNCTION public.planning_start_notes(p_org_id uuid, p_branch_id uuid)
RETURNS TABLE (
  id                    uuid,
  note_number           text,
  branch_id             uuid,
  title                 text,
  content               jsonb,
  scope                 text,
  branch_can_edit       boolean,
  pinned_for_audience   boolean,
  is_important          boolean,
  important_dismissible boolean,
  show_until            timestamptz,
  card_wide             boolean,
  version               integer,
  created_by            uuid,
  updated_by            uuid,
  content_updated_at    timestamptz,
  pinned_by_me          boolean,
  pin_order             integer,
  hidden_version        integer,
  access                text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    n.id, n.note_number, n.branch_id, n.title, n.content, n.scope, n.branch_can_edit,
    n.pinned_for_audience, n.is_important, n.important_dismissible, n.show_until,
    n.card_wide, n.version, n.created_by, n.updated_by, n.content_updated_at,
    coalesce(s.pinned, false), s.pin_order, s.hidden_version,
    public.planning_note_access(n.id)
  FROM public.planning_notes n
  LEFT JOIN public.planning_note_user_state s
    ON s.note_id = n.id AND s.user_id = auth.uid()
  WHERE n.organization_id = p_org_id
    AND n.deleted_at IS NULL
    AND (
      coalesce(s.pinned, false)
      OR (
        n.pinned_for_audience
        AND (n.show_until IS NULL OR n.show_until > now())
        AND (n.scope = 'people' OR n.branch_id = p_branch_id)
      )
    )
  ORDER BY
    (n.is_important AND n.pinned_for_audience AND (n.show_until IS NULL OR n.show_until > now())) DESC,
    s.pin_order ASC NULLS LAST,
    CASE WHEN n.pinned_for_audience THEN n.pinned_at END DESC NULLS LAST,
    n.content_updated_at DESC
  LIMIT 30;
$$;

REVOKE ALL ON FUNCTION public.planning_start_notes(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.planning_start_notes(uuid, uuid) TO authenticated, service_role;
