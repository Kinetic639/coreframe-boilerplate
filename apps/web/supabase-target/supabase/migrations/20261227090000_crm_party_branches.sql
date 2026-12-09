-- =============================================================================
-- CRM: oddziały kontrahentów i powiązanie z oddziałami organizacji.
--
-- 1. parent_party_id: kontrahent może być oddziałem innego kontrahenta
--    (centrali). Oddział jest pełnym kontrahentem z własnym numerem, adresem,
--    osobami i warunkami; centrala ma listę swoich oddziałów. Jeden poziom:
--    centrala nie może sama być oddziałem, a oddział nie może mieć oddziałów.
-- 2. own_branch_id: kontrahent może odpowiadać oddziałowi własnej organizacji
--    (np. do dokumentów między oddziałami). Jeden kontrahent na oddział.
-- 3. Scalenie duplikatu przenosi jego oddziały do kontrahenta docelowego.
--
-- Klucze są złożone z organization_id, więc nie da się wskazać centrali ani
-- oddziału z innej organizacji. RLS tabeli crm_parties obejmuje nowe kolumny.
-- =============================================================================

ALTER TABLE public.crm_parties
  ADD COLUMN IF NOT EXISTS parent_party_id uuid,
  ADD COLUMN IF NOT EXISTS own_branch_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'crm_parties_parent_party_fkey'
  ) THEN
    ALTER TABLE public.crm_parties
      ADD CONSTRAINT crm_parties_parent_party_fkey
      FOREIGN KEY (organization_id, parent_party_id)
      REFERENCES public.crm_parties (organization_id, id)
      ON DELETE SET NULL (parent_party_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'crm_parties_own_branch_fkey'
  ) THEN
    ALTER TABLE public.crm_parties
      ADD CONSTRAINT crm_parties_own_branch_fkey
      FOREIGN KEY (own_branch_id, organization_id)
      REFERENCES public.branches (id, organization_id)
      ON DELETE SET NULL (own_branch_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'crm_parties_parent_not_self'
  ) THEN
    ALTER TABLE public.crm_parties
      ADD CONSTRAINT crm_parties_parent_not_self CHECK (parent_party_id <> id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS crm_parties_parent_party_idx
  ON public.crm_parties (organization_id, parent_party_id)
  WHERE parent_party_id IS NOT NULL AND deleted_at IS NULL;

-- Jeden kontrahent na oddział organizacji.
CREATE UNIQUE INDEX IF NOT EXISTS crm_parties_own_branch_unique
  ON public.crm_parties (organization_id, own_branch_id)
  WHERE own_branch_id IS NOT NULL AND deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- Jeden poziom: centrala nie jest oddziałem, oddział nie ma oddziałów.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_parties_check_parent()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.parent_party_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.crm_parties p
    WHERE p.id = NEW.parent_party_id
      AND p.organization_id = NEW.organization_id
      AND p.parent_party_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'crm_parent_is_branch'
      USING HINT = 'Centrala nie może być oddziałem innego kontrahenta.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.crm_parties c
    WHERE c.parent_party_id = NEW.id
      AND c.organization_id = NEW.organization_id
      AND c.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'crm_party_has_branches'
      USING HINT = 'Kontrahent z oddziałami nie może być oddziałem.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS crm_parties_check_parent ON public.crm_parties;
CREATE TRIGGER crm_parties_check_parent
  BEFORE INSERT OR UPDATE OF parent_party_id ON public.crm_parties
  FOR EACH ROW
  EXECUTE FUNCTION public.crm_parties_check_parent();

-- ---------------------------------------------------------------------------
-- Scalenie: oddziały duplikatu przechodzą do kontrahenta docelowego
-- (a gdy ten sam jest oddziałem, do jego centrali).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_parties_move_branches_on_merge()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_target uuid;
BEGIN
  IF NEW.merged_into_party_id IS NULL
     OR NEW.merged_into_party_id IS NOT DISTINCT FROM OLD.merged_into_party_id THEN
    RETURN NEW;
  END IF;

  SELECT coalesce(t.parent_party_id, t.id) INTO v_target
  FROM public.crm_parties t
  WHERE t.id = NEW.merged_into_party_id AND t.organization_id = NEW.organization_id;

  UPDATE public.crm_parties c
  SET parent_party_id = CASE WHEN c.id = v_target THEN NULL ELSE v_target END
  WHERE c.organization_id = NEW.organization_id
    AND c.parent_party_id = NEW.id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS crm_parties_move_branches_on_merge ON public.crm_parties;
CREATE TRIGGER crm_parties_move_branches_on_merge
  AFTER UPDATE OF merged_into_party_id ON public.crm_parties
  FOR EACH ROW
  EXECUTE FUNCTION public.crm_parties_move_branches_on_merge();

-- PostgREST od razu przeładowuje schemat.
NOTIFY pgrst, 'reload schema';
