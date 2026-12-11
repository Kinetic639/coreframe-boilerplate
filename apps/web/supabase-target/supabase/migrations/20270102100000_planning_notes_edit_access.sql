-- Notatki: zmienia notatkę tylko ktoś, kto ma prawo ją edytować.
--
-- Wcześniej planning.notes.manage dawało prawo edycji każdej notatki
-- oddziału (także ustawionej na „Tylko autor”), a planning.notes.publish
-- pozwalało czytelnikowi zmieniać przypięcie i „Ważne”. Teraz:
--   * edytuje autor, osoba z udostępnieniem „może edytować” albo oddział,
--     gdy autor na to pozwolił (branch_can_edit);
--   * przypięcie i „Ważne” zmienia tylko ktoś z tej grupy, kto ma też
--     planning.notes.publish / planning.notes.important (strażnik bez zmian).

CREATE OR REPLACE FUNCTION public.planning_note_access(p_note_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_note  RECORD;
  v_share boolean;
BEGIN
  IF v_uid IS NULL OR p_note_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT n.organization_id, n.branch_id, n.created_by, n.scope, n.branch_can_edit
    INTO v_note
  FROM public.planning_notes n
  WHERE n.id = p_note_id;

  IF NOT FOUND OR NOT public.is_org_member(v_note.organization_id) THEN
    RETURN NULL;
  END IF;

  IF v_note.created_by = v_uid THEN
    RETURN 'owner';
  END IF;

  IF v_note.scope = 'private' THEN
    RETURN NULL;
  END IF;

  SELECT s.can_edit INTO v_share
  FROM public.planning_note_shares s
  WHERE s.note_id = p_note_id AND s.user_id = v_uid;

  IF FOUND THEN
    RETURN CASE WHEN v_share THEN 'editor' ELSE 'viewer' END;
  END IF;

  IF v_note.scope = 'branch'
     AND public.has_branch_permission(v_note.organization_id, v_note.branch_id, 'planning.notes.read') THEN
    RETURN CASE WHEN v_note.branch_can_edit THEN 'editor' ELSE 'viewer' END;
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.planning_note_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.planning_note_access(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS planning_notes_update ON public.planning_notes;
CREATE POLICY planning_notes_update ON public.planning_notes
  FOR UPDATE TO authenticated
  USING (
    deleted_at IS NULL
    AND public.planning_note_access(id) IN ('owner', 'editor')
  )
  WITH CHECK (public.planning_note_access(id) IS NOT NULL);
