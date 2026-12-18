-- Zadania przypięte na Pulpicie (panel Zadania, zakładka „Przypięte”).
--
-- Przypięcie jest osobiste: każdy przypina zadania tylko dla siebie i widzi
-- tylko swoje przypięcia. Samo zadanie czyta się dalej według jego polityk,
-- więc przypięte zadanie, do którego ktoś stracił dostęp, po prostu znika z
-- panelu. Usunięcie zadania usuwa jego przypięcia.

CREATE TABLE IF NOT EXISTS public.planning_task_start_pins (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  task_id         uuid NOT NULL REFERENCES public.planning_tasks(id) ON DELETE CASCADE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, task_id)
);

CREATE INDEX IF NOT EXISTS planning_task_start_pins_user_org
  ON public.planning_task_start_pins (user_id, organization_id, created_at);

ALTER TABLE public.planning_task_start_pins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS planning_task_start_pins_select ON public.planning_task_start_pins;
CREATE POLICY planning_task_start_pins_select ON public.planning_task_start_pins
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS planning_task_start_pins_insert ON public.planning_task_start_pins;
CREATE POLICY planning_task_start_pins_insert ON public.planning_task_start_pins
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND public.is_org_member(organization_id)
    AND EXISTS (
      SELECT 1 FROM public.planning_tasks t
      WHERE t.id = task_id AND t.organization_id = planning_task_start_pins.organization_id
    )
  );

DROP POLICY IF EXISTS planning_task_start_pins_delete ON public.planning_task_start_pins;
CREATE POLICY planning_task_start_pins_delete ON public.planning_task_start_pins
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

REVOKE ALL ON public.planning_task_start_pins FROM anon;
GRANT SELECT, INSERT, DELETE ON public.planning_task_start_pins TO authenticated;
