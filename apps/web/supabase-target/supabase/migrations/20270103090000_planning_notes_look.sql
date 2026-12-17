-- Notatki: wygląd notatki (ikona i kolor) oraz własne presety wyglądu.
--
-- * planning_notes.icon / color: ikona (nazwa ikony z zestawu aplikacji) i kolor
--   (#RRGGBB). Puste = wygląd domyślny („Ważne” bez własnego wyglądu ma
--   ostrzeżenie w kolorze bursztynowym). Zmienia je ten, kto edytuje notatkę
--   (polityka UPDATE planning_notes).
-- * planning_note_look_presets: presety użytkownika (nazwa, ikona, kolor),
--   widoczne tylko dla niego, w ramach organizacji. Presety wbudowane
--   (Informacja, Ostrzeżenie, Ważne, …) są w aplikacji.
-- * planning_start_notes() zwraca też ikonę i kolor (zmienia się typ wyniku,
--   więc DROP + CREATE).

ALTER TABLE public.planning_notes
  ADD COLUMN IF NOT EXISTS icon text,
  ADD COLUMN IF NOT EXISTS color text;

ALTER TABLE public.planning_notes
  DROP CONSTRAINT IF EXISTS planning_notes_icon_check,
  ADD CONSTRAINT planning_notes_icon_check CHECK (icon IS NULL OR icon ~ '^[A-Za-z0-9]{1,48}$'),
  DROP CONSTRAINT IF EXISTS planning_notes_color_check,
  ADD CONSTRAINT planning_notes_color_check CHECK (color IS NULL OR color ~ '^#[0-9A-Fa-f]{6}$');

CREATE TABLE IF NOT EXISTS public.planning_note_look_presets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name            text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  icon            text NOT NULL CHECK (icon ~ '^[A-Za-z0-9]{1,48}$'),
  color           text NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS planning_note_look_presets_user
  ON public.planning_note_look_presets (user_id, organization_id, created_at);

ALTER TABLE public.planning_note_look_presets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS planning_note_look_presets_select ON public.planning_note_look_presets;
CREATE POLICY planning_note_look_presets_select ON public.planning_note_look_presets
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS planning_note_look_presets_insert ON public.planning_note_look_presets;
CREATE POLICY planning_note_look_presets_insert ON public.planning_note_look_presets
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.is_org_member(organization_id));

DROP POLICY IF EXISTS planning_note_look_presets_delete ON public.planning_note_look_presets;
CREATE POLICY planning_note_look_presets_delete ON public.planning_note_look_presets
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

REVOKE ALL ON public.planning_note_look_presets FROM anon;
GRANT SELECT, INSERT, DELETE ON public.planning_note_look_presets TO authenticated;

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
  icon                  text,
  color                 text,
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
    n.card_wide, n.icon, n.color, n.version, n.created_by, n.updated_by, n.content_updated_at,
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
