-- =============================================================================
-- Planning notes: the author sees a note they have just created.
--
-- planning_notes_select asked planning_note_access(id), which reads the note
-- from the table. During "INSERT ... RETURNING" (how the app creates a note)
-- the new row is not visible to that lookup yet, so the check failed and
-- creating any note ended in "new row violates row-level security policy".
-- The author is now recognised from the row itself; everyone else is still
-- decided by planning_note_access().
-- =============================================================================

DROP POLICY IF EXISTS planning_notes_select ON public.planning_notes;
CREATE POLICY planning_notes_select ON public.planning_notes
  FOR SELECT TO authenticated
  USING (
    (created_by = auth.uid() AND public.is_org_member(organization_id))
    OR public.planning_note_access(id) IS NOT NULL
  );
