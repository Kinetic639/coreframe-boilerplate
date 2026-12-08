-- =============================================================================
-- CRM, etap 2: NIP, rejestry i porządek w danych.
--
--   1. Nowe pola kontrahenta: kraj, domyślny termin płatności i waluta, tagi,
--      status VAT z datą sprawdzenia, „scalony z”. NIP w postaci znormalizowanej
--      (bez spacji, kresek i prefiksu PL) do wyszukiwania duplikatów.
--   2. Rachunki bankowe kontrahenta (z datą sprawdzenia na Białej liście).
--   3. Cache odpowiedzi rejestrów (Biała lista VAT, VIES) na organizację i
--      dzienny licznik zapytań do Białej listy (limit MF).
--   4. crm_find_party_duplicates: ten sam NIP albo bardzo podobna nazwa.
--   5. crm_merge_parties: scalenie duplikatu z kontrahentem docelowym.
--   6. crm_party_card i crm_party_usage: nowe pola, rachunki, dokumenty
--      kontrahentów scalonych.
--   7. crm_create_party: nowe pola i rachunki w jednym zapisie.
--
-- Wszystko SECURITY INVOKER poza crm_registry_take_quota: licznik jest wspólny
-- dla całej aplikacji (limit MF liczy się od adresu serwera), więc żadna
-- organizacja nie może go czytać ani zmieniać bezpośrednio.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Nowe pola kontrahenta
-- ---------------------------------------------------------------------------

-- NIP bez spacji, kresek i kropek; polski NIP bez prefiksu PL.
CREATE OR REPLACE FUNCTION public.crm_normalize_tax_id(p_tax_id text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO ''
AS $$
  SELECT nullif(
    regexp_replace(
      regexp_replace(upper(coalesce(p_tax_id, '')), '[^0-9A-Z]', '', 'g'),
      '^PL([0-9]{10})$', '\1'
    ),
    ''
  );
$$;

ALTER TABLE public.crm_parties
  ADD COLUMN IF NOT EXISTS country_code text NOT NULL DEFAULT 'PL',
  ADD COLUMN IF NOT EXISTS default_payment_days integer,
  ADD COLUMN IF NOT EXISTS default_currency text,
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS vat_status text,
  ADD COLUMN IF NOT EXISTS vat_status_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS merged_into_party_id uuid,
  ADD COLUMN IF NOT EXISTS tax_id_normalized text
    GENERATED ALWAYS AS (public.crm_normalize_tax_id(tax_id)) STORED;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_parties_country_code_check') THEN
    ALTER TABLE public.crm_parties
      ADD CONSTRAINT crm_parties_country_code_check CHECK (country_code ~ '^[A-Z]{2}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_parties_default_payment_days_check') THEN
    ALTER TABLE public.crm_parties
      ADD CONSTRAINT crm_parties_default_payment_days_check
      CHECK (default_payment_days IS NULL OR default_payment_days BETWEEN 0 AND 365);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_parties_default_currency_check') THEN
    ALTER TABLE public.crm_parties
      ADD CONSTRAINT crm_parties_default_currency_check
      CHECK (default_currency IS NULL OR default_currency ~ '^[A-Z]{3}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_parties_vat_status_check') THEN
    ALTER TABLE public.crm_parties
      ADD CONSTRAINT crm_parties_vat_status_check
      CHECK (vat_status IS NULL OR vat_status IN ('active', 'exempt', 'not_registered', 'invalid'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_parties_tags_check') THEN
    ALTER TABLE public.crm_parties
      ADD CONSTRAINT crm_parties_tags_check CHECK (cardinality(tags) <= 30);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_parties_merged_into_fkey') THEN
    ALTER TABLE public.crm_parties
      ADD CONSTRAINT crm_parties_merged_into_fkey
      FOREIGN KEY (organization_id, merged_into_party_id)
      REFERENCES public.crm_parties (organization_id, id)
      ON DELETE SET NULL (merged_into_party_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_parties_not_merged_into_self') THEN
    ALTER TABLE public.crm_parties
      ADD CONSTRAINT crm_parties_not_merged_into_self CHECK (merged_into_party_id IS DISTINCT FROM id);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS crm_parties_tax_id_normalized_idx
  ON public.crm_parties (organization_id, tax_id_normalized)
  WHERE tax_id_normalized IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS crm_parties_merged_into_idx
  ON public.crm_parties (merged_into_party_id)
  WHERE merged_into_party_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS crm_parties_tags_idx
  ON public.crm_parties USING gin (tags)
  WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- 2. Rachunki bankowe
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.crm_party_bank_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  party_id uuid NOT NULL,
  account_number text NOT NULL CHECK (account_number ~ '^[A-Z0-9]{8,34}$'),
  bank_name text,
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  is_default boolean NOT NULL DEFAULT false,
  whitelist_verified_at timestamptz,
  notes text,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT crm_party_bank_accounts_org_party_fkey
    FOREIGN KEY (organization_id, party_id)
    REFERENCES public.crm_parties (organization_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS crm_party_bank_accounts_active_unique
  ON public.crm_party_bank_accounts (party_id, account_number)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS crm_party_bank_accounts_org_party_idx
  ON public.crm_party_bank_accounts (organization_id, party_id)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS crm_party_bank_accounts_created_by_idx
  ON public.crm_party_bank_accounts (created_by);

ALTER TABLE public.crm_party_bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_party_bank_accounts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS crm_party_bank_accounts_select ON public.crm_party_bank_accounts;
CREATE POLICY crm_party_bank_accounts_select ON public.crm_party_bank_accounts
  FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'crm.parties.read')
    AND EXISTS (
      SELECT 1 FROM public.crm_parties p
      WHERE p.id = crm_party_bank_accounts.party_id
        AND p.organization_id = crm_party_bank_accounts.organization_id
        AND p.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS crm_party_bank_accounts_insert ON public.crm_party_bank_accounts;
CREATE POLICY crm_party_bank_accounts_insert ON public.crm_party_bank_accounts
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'crm.parties.update')
    AND EXISTS (
      SELECT 1 FROM public.crm_parties p
      WHERE p.id = crm_party_bank_accounts.party_id
        AND p.organization_id = crm_party_bank_accounts.organization_id
        AND p.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS crm_party_bank_accounts_update ON public.crm_party_bank_accounts;
CREATE POLICY crm_party_bank_accounts_update ON public.crm_party_bank_accounts
  FOR UPDATE TO authenticated
  USING (
    public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'crm.parties.update')
  )
  WITH CHECK (
    public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'crm.parties.update')
    AND EXISTS (
      SELECT 1 FROM public.crm_parties p
      WHERE p.id = crm_party_bank_accounts.party_id
        AND p.organization_id = crm_party_bank_accounts.organization_id
        AND p.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS crm_party_bank_accounts_delete_deny ON public.crm_party_bank_accounts;
CREATE POLICY crm_party_bank_accounts_delete_deny ON public.crm_party_bank_accounts
  FOR DELETE TO authenticated
  USING (false);

GRANT SELECT, INSERT, UPDATE ON public.crm_party_bank_accounts TO authenticated;
REVOKE ALL ON public.crm_party_bank_accounts FROM anon;

-- Kto dodał lub zmienił rachunek kontrahenta, zostaje w dzienniku zmian.
DO $$
BEGIN
  PERFORM audit.enable_tracking('public.crm_party_bank_accounts'::regclass);
END
$$;

-- Dodaje (p_id NULL) albo zmienia rachunek. Rachunek domyślny zdejmuje flagę
-- z poprzedniego. Numer bez spacji i kresek.
CREATE OR REPLACE FUNCTION public.crm_save_party_bank_account(
  p_org uuid,
  p_party uuid,
  p_id uuid,
  p_account jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_id uuid;
  v_default boolean := coalesce((p_account ->> 'is_default')::boolean, false);
  v_number text := regexp_replace(upper(coalesce(p_account ->> 'account_number', '')), '[^0-9A-Z]', '', 'g');
BEGIN
  IF v_number !~ '^[A-Z0-9]{8,34}$' THEN
    RAISE EXCEPTION 'crm_invalid' USING ERRCODE = '22023';
  END IF;

  IF v_default THEN
    UPDATE public.crm_party_bank_accounts
    SET is_default = false
    WHERE organization_id = p_org AND party_id = p_party AND is_default
      AND deleted_at IS NULL AND id IS DISTINCT FROM p_id;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.crm_party_bank_accounts (
      organization_id, party_id, account_number, bank_name, currency, is_default,
      whitelist_verified_at, notes, created_by
    )
    VALUES (
      p_org, p_party, v_number,
      nullif(trim(p_account ->> 'bank_name'), ''),
      nullif(upper(trim(p_account ->> 'currency')), ''),
      v_default,
      nullif(p_account ->> 'whitelist_verified_at', '')::timestamptz,
      nullif(trim(p_account ->> 'notes'), ''),
      auth.uid()
    )
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.crm_party_bank_accounts
    SET account_number = v_number,
        bank_name = nullif(trim(p_account ->> 'bank_name'), ''),
        currency = nullif(upper(trim(p_account ->> 'currency')), ''),
        is_default = v_default,
        -- Inny numer niż sprawdzony: weryfikacja przestaje obowiązywać.
        whitelist_verified_at = CASE
          WHEN account_number = v_number THEN
            coalesce(nullif(p_account ->> 'whitelist_verified_at', '')::timestamptz, whitelist_verified_at)
          ELSE nullif(p_account ->> 'whitelist_verified_at', '')::timestamptz
        END,
        notes = nullif(trim(p_account ->> 'notes'), ''),
        updated_at = now()
    WHERE id = p_id AND organization_id = p_org AND party_id = p_party AND deleted_at IS NULL
    RETURNING id INTO v_id;

    IF v_id IS NULL THEN
      RAISE EXCEPTION 'crm_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Cache rejestrów i dzienny limit Białej listy
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.crm_registry_cache (
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('whitelist', 'vies')),
  identifier text NOT NULL CHECK (identifier ~ '^[A-Z0-9]{2,20}$'),
  payload jsonb NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, source, identifier)
);

CREATE INDEX IF NOT EXISTS crm_registry_cache_fetched_idx
  ON public.crm_registry_cache (fetched_at);

ALTER TABLE public.crm_registry_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_registry_cache FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS crm_registry_cache_select ON public.crm_registry_cache;
CREATE POLICY crm_registry_cache_select ON public.crm_registry_cache
  FOR SELECT TO authenticated
  USING (
    public.is_org_member(organization_id)
    AND (
      public.has_permission(organization_id, 'crm.parties.create')
      OR public.has_permission(organization_id, 'crm.parties.update')
    )
  );

DROP POLICY IF EXISTS crm_registry_cache_insert ON public.crm_registry_cache;
CREATE POLICY crm_registry_cache_insert ON public.crm_registry_cache
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_org_member(organization_id)
    AND (
      public.has_permission(organization_id, 'crm.parties.create')
      OR public.has_permission(organization_id, 'crm.parties.update')
    )
  );

DROP POLICY IF EXISTS crm_registry_cache_update ON public.crm_registry_cache;
CREATE POLICY crm_registry_cache_update ON public.crm_registry_cache
  FOR UPDATE TO authenticated
  USING (
    public.is_org_member(organization_id)
    AND (
      public.has_permission(organization_id, 'crm.parties.create')
      OR public.has_permission(organization_id, 'crm.parties.update')
    )
  )
  WITH CHECK (
    public.is_org_member(organization_id)
    AND (
      public.has_permission(organization_id, 'crm.parties.create')
      OR public.has_permission(organization_id, 'crm.parties.update')
    )
  );

GRANT SELECT, INSERT, UPDATE ON public.crm_registry_cache TO authenticated;
REVOKE ALL ON public.crm_registry_cache FROM anon;

-- Licznik zapytań na dzień (czas polski). Bez polityk: tylko przez funkcję.
CREATE TABLE IF NOT EXISTS public.crm_registry_quota (
  day date NOT NULL,
  source text NOT NULL,
  used integer NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source)
);

ALTER TABLE public.crm_registry_quota ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_registry_quota FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_registry_quota FROM PUBLIC, anon, authenticated;

-- Zajmuje jedno zapytanie z dziennej puli. false: pula na dziś się skończyła.
CREATE OR REPLACE FUNCTION public.crm_registry_take_quota(
  p_org uuid,
  p_source text,
  p_limit integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_day date := (now() AT TIME ZONE 'Europe/Warsaw')::date;
  v_used integer;
BEGIN
  IF auth.uid() IS NULL
     OR NOT public.is_org_member(p_org)
     OR NOT (
       public.has_permission(p_org, 'crm.parties.create')
       OR public.has_permission(p_org, 'crm.parties.update')
     ) THEN
    RAISE EXCEPTION 'crm_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_source NOT IN ('whitelist', 'vies') OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100000 THEN
    RAISE EXCEPTION 'crm_invalid' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.crm_registry_quota AS q (day, source, used)
  VALUES (v_day, p_source, 1)
  ON CONFLICT (day, source) DO UPDATE
    SET used = q.used + 1
    WHERE q.used < p_limit
  RETURNING used INTO v_used;

  -- Stare dni nie są potrzebne.
  DELETE FROM public.crm_registry_quota WHERE day < v_day - 7;

  RETURN v_used IS NOT NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Duplikaty
-- ---------------------------------------------------------------------------

-- Kontrahenci z tym samym NIP albo bardzo podobną nazwą (bez scalonych).
CREATE OR REPLACE FUNCTION public.crm_find_party_duplicates(
  p_org uuid,
  p_tax_id text,
  p_name text,
  p_exclude uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $$
  WITH input AS (
    SELECT
      public.crm_normalize_tax_id(p_tax_id) AS tax,
      nullif(lower(trim(coalesce(p_name, ''))), '') AS name
  ),
  matches AS (
    SELECT
      p.id, p.counterparty_number, p.display_name, p.legal_name, p.tax_id, p.status,
      (i.tax IS NOT NULL AND p.tax_id_normalized = i.tax) AS same_tax_id,
      CASE
        WHEN i.name IS NULL THEN 0
        ELSE greatest(
          extensions.similarity(lower(p.display_name), i.name),
          extensions.similarity(lower(coalesce(p.legal_name, '')), i.name)
        )
      END AS name_similarity
    FROM public.crm_parties p, input i
    WHERE p.organization_id = p_org
      AND p.deleted_at IS NULL
      AND p.merged_into_party_id IS NULL
      AND (p_exclude IS NULL OR p.id <> p_exclude)
      AND (
        (i.tax IS NOT NULL AND p.tax_id_normalized = i.tax)
        OR (i.name IS NOT NULL AND (
          lower(p.display_name) OPERATOR(extensions.%) i.name
          OR lower(coalesce(p.legal_name, '')) OPERATOR(extensions.%) i.name
        ))
      )
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id,
    'counterparty_number', m.counterparty_number,
    'display_name', m.display_name,
    'legal_name', m.legal_name,
    'tax_id', m.tax_id,
    'status', m.status,
    'reason', CASE WHEN m.same_tax_id THEN 'tax_id' ELSE 'name' END,
    'similarity', round(m.name_similarity::numeric, 2)
  ) ORDER BY m.same_tax_id DESC, m.name_similarity DESC), '[]'::jsonb)
  FROM (
    SELECT * FROM matches
    WHERE same_tax_id OR name_similarity >= 0.6
    ORDER BY same_tax_id DESC, name_similarity DESC
    LIMIT 10
  ) m;
$$;

-- ---------------------------------------------------------------------------
-- 5. Scalanie duplikatów
-- ---------------------------------------------------------------------------
-- Role, osoby, adresy, rachunki i produkty przechodzą na kontrahenta
-- docelowego; puste pola docelowego uzupełniają się danymi duplikatu.
-- Duplikat zostaje w archiwum ze wskazaniem, z kim go scalono, a jego
-- dokumenty magazynowe pokazują się na karcie kontrahenta docelowego.

CREATE OR REPLACE FUNCTION public.crm_merge_parties(
  p_org uuid,
  p_target uuid,
  p_source uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_target public.crm_parties%ROWTYPE;
  v_source public.crm_parties%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'crm_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_target = p_source THEN
    RAISE EXCEPTION 'crm_merge_invalid' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_target FROM public.crm_parties
  WHERE id = p_target AND organization_id = p_org AND deleted_at IS NULL
  FOR UPDATE;
  SELECT * INTO v_source FROM public.crm_parties
  WHERE id = p_source AND organization_id = p_org AND deleted_at IS NULL
  FOR UPDATE;

  IF v_target.id IS NULL OR v_source.id IS NULL THEN
    RAISE EXCEPTION 'crm_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_source.merged_into_party_id IS NOT NULL OR v_target.merged_into_party_id IS NOT NULL THEN
    RAISE EXCEPTION 'crm_merge_invalid' USING ERRCODE = 'P0001';
  END IF;

  -- Role (przed produktami: dostawca produktu musi mieć rolę dostawcy).
  INSERT INTO public.crm_party_roles (organization_id, party_id, role)
  SELECT p_org, p_target, r.role
  FROM public.crm_party_roles r
  WHERE r.party_id = p_source AND r.organization_id = p_org
  ON CONFLICT (party_id, role) DO NOTHING;

  -- Osoby: ta sama osoba w tej samej roli już jest przy docelowym → usuń
  -- powiązanie duplikatu; „główna osoba” zostaje ta z docelowego.
  UPDATE public.crm_party_contacts s
  SET deleted_at = now()
  WHERE s.organization_id = p_org AND s.party_id = p_source AND s.deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.crm_party_contacts t
      WHERE t.organization_id = p_org AND t.party_id = p_target AND t.deleted_at IS NULL
        AND t.contact_id = s.contact_id AND t.relationship_type = s.relationship_type
    );
  UPDATE public.crm_party_contacts s
  SET party_id = p_target,
      is_primary = s.is_primary AND NOT EXISTS (
        SELECT 1 FROM public.crm_party_contacts t
        WHERE t.organization_id = p_org AND t.party_id = p_target
          AND t.deleted_at IS NULL AND t.is_primary
      )
  WHERE s.organization_id = p_org AND s.party_id = p_source AND s.deleted_at IS NULL;

  -- Adresy: domyślny zostaje ten z docelowego.
  UPDATE public.crm_party_addresses a
  SET party_id = p_target,
      is_default = a.is_default AND NOT EXISTS (
        SELECT 1 FROM public.crm_party_addresses t
        WHERE t.organization_id = p_org AND t.party_id = p_target
          AND t.deleted_at IS NULL AND t.is_default
      ),
      updated_at = now()
  WHERE a.organization_id = p_org AND a.party_id = p_source AND a.deleted_at IS NULL;

  -- Rachunki: ten sam numer już jest → zostaje jeden.
  UPDATE public.crm_party_bank_accounts s
  SET deleted_at = now()
  WHERE s.organization_id = p_org AND s.party_id = p_source AND s.deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.crm_party_bank_accounts t
      WHERE t.organization_id = p_org AND t.party_id = p_target AND t.deleted_at IS NULL
        AND t.account_number = s.account_number
    );
  UPDATE public.crm_party_bank_accounts s
  SET party_id = p_target,
      is_default = s.is_default AND NOT EXISTS (
        SELECT 1 FROM public.crm_party_bank_accounts t
        WHERE t.organization_id = p_org AND t.party_id = p_target
          AND t.deleted_at IS NULL AND t.is_default
      ),
      updated_at = now()
  WHERE s.organization_id = p_org AND s.party_id = p_source AND s.deleted_at IS NULL;

  -- Produkty: docelowy już dostarcza ten produkt → zostają jego warunki.
  UPDATE public.warehouse_item_suppliers s
  SET deleted_at = now(), updated_at = now()
  WHERE s.organization_id = p_org AND s.party_id = p_source AND s.deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.warehouse_item_suppliers t
      WHERE t.organization_id = p_org AND t.party_id = p_target AND t.deleted_at IS NULL
        AND t.item_id = s.item_id
    );
  UPDATE public.warehouse_item_suppliers s
  SET party_id = p_target, updated_at = now()
  WHERE s.organization_id = p_org AND s.party_id = p_source AND s.deleted_at IS NULL;

  -- Domyślny dostawca PZ w ustawieniach magazynu (gdy wolno je zmieniać).
  UPDATE public.inventory_settings
  SET svwms_default_counterparty_id = p_target
  WHERE organization_id = p_org AND svwms_default_counterparty_id = p_source;

  -- Puste pola docelowego z danych duplikatu.
  UPDATE public.crm_parties t
  SET legal_name = coalesce(t.legal_name, v_source.legal_name),
      tax_id = coalesce(t.tax_id, v_source.tax_id),
      vat_id = coalesce(t.vat_id, v_source.vat_id),
      regon = coalesce(t.regon, v_source.regon),
      krs = coalesce(t.krs, v_source.krs),
      email = coalesce(t.email, v_source.email),
      phone = coalesce(t.phone, v_source.phone),
      website = coalesce(t.website, v_source.website),
      logo_storage_path = coalesce(t.logo_storage_path, v_source.logo_storage_path),
      notes = CASE
        WHEN v_source.notes IS NULL THEN t.notes
        WHEN t.notes IS NULL THEN v_source.notes
        ELSE t.notes || E'\n\n' || v_source.notes
      END,
      default_payment_days = coalesce(t.default_payment_days, v_source.default_payment_days),
      default_currency = coalesce(t.default_currency, v_source.default_currency),
      account_manager_user_id = coalesce(t.account_manager_user_id, v_source.account_manager_user_id),
      tags = ARRAY(SELECT DISTINCT unnest(t.tags || v_source.tags) ORDER BY 1),
      updated_by = v_user,
      updated_at = now()
  WHERE t.id = p_target AND t.organization_id = p_org;

  UPDATE public.crm_parties
  SET status = 'archived',
      merged_into_party_id = p_target,
      updated_by = v_user,
      updated_at = now()
  WHERE id = p_source AND organization_id = p_org;

  RETURN p_target;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Karta kontrahenta i użycie: nowe pola, rachunki, dokumenty scalonych
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.crm_party_card(
  p_org uuid,
  p_party uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $$
  WITH party_ids AS (
    SELECT p_party::text AS id
    UNION ALL
    SELECT m.id::text
    FROM public.crm_parties m
    WHERE m.organization_id = p_org AND m.merged_into_party_id = p_party
  )
  SELECT jsonb_build_object(
    'id', p.id,
    'organization_id', p.organization_id,
    'counterparty_number', p.counterparty_number,
    'party_kind', p.party_kind,
    'display_name', p.display_name,
    'legal_name', p.legal_name,
    'tax_id', p.tax_id,
    'vat_id', p.vat_id,
    'regon', p.regon,
    'krs', p.krs,
    'email', p.email,
    'phone', p.phone,
    'website', p.website,
    'logo_storage_path', p.logo_storage_path,
    'status', p.status,
    'notes', p.notes,
    'created_at', p.created_at,
    'updated_at', p.updated_at,
    'account_manager_user_id', p.account_manager_user_id,
    'country_code', p.country_code,
    'default_payment_days', p.default_payment_days,
    'default_currency', p.default_currency,
    'tags', to_jsonb(p.tags),
    'vat_status', p.vat_status,
    'vat_status_checked_at', p.vat_status_checked_at,
    'merged_into_party_id', p.merged_into_party_id,
    'merged_from', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id,
        'counterparty_number', m.counterparty_number,
        'display_name', m.display_name
      ) ORDER BY m.counterparty_number)
      FROM public.crm_parties m
      WHERE m.merged_into_party_id = p.id AND m.organization_id = p.organization_id
        AND m.deleted_at IS NULL
    ), '[]'::jsonb),
    'bank_accounts', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', b.id,
        'account_number', b.account_number,
        'bank_name', b.bank_name,
        'currency', b.currency,
        'is_default', b.is_default,
        'whitelist_verified_at', b.whitelist_verified_at,
        'notes', b.notes
      ) ORDER BY b.is_default DESC, b.created_at)
      FROM public.crm_party_bank_accounts b
      WHERE b.party_id = p.id AND b.organization_id = p.organization_id
        AND b.deleted_at IS NULL
    ), '[]'::jsonb),
    'account_manager', (
      SELECT jsonb_build_object(
        'user_id', u.id,
        'display_name', nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''),
        'email', u.email,
        'avatar_url', u.avatar_url
      )
      FROM public.users u
      WHERE u.id = p.account_manager_user_id
    ),
    'roles', coalesce((
      SELECT jsonb_agg(r.role ORDER BY r.role)
      FROM public.crm_party_roles r
      WHERE r.party_id = p.id AND r.organization_id = p.organization_id
    ), '[]'::jsonb),
    'contacts', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id,
        'party_id', l.party_id,
        'contact_id', l.contact_id,
        'relationship_type', l.relationship_type,
        'is_primary', l.is_primary,
        'notes', l.notes,
        'contact_display_name', c.display_name,
        'contact_email', c.email,
        'contact_phone', c.phone,
        'contact_mobile', c.mobile,
        'contact_job_title', c.job_title,
        'contact_linked_user_id', c.linked_user_id
      ) ORDER BY l.is_primary DESC, c.display_name)
      FROM public.crm_party_contacts l
      JOIN public.crm_contacts c
        ON c.id = l.contact_id AND c.organization_id = l.organization_id
      WHERE l.party_id = p.id AND l.organization_id = p.organization_id
        AND l.deleted_at IS NULL AND c.deleted_at IS NULL
    ), '[]'::jsonb),
    'addresses', coalesce((
      SELECT jsonb_agg(
        to_jsonb(a) - 'organization_id' - 'created_at' - 'updated_at' - 'deleted_at'
        ORDER BY a.is_default DESC, a.address_type, a.created_at
      )
      FROM public.crm_party_addresses a
      WHERE a.party_id = p.id AND a.organization_id = p.organization_id
        AND a.deleted_at IS NULL
    ), '[]'::jsonb),
    'supplied_items', coalesce((
      SELECT jsonb_agg(item ORDER BY (item ->> 'is_primary')::boolean DESC, item ->> 'item_name')
      FROM (
        SELECT jsonb_build_object(
          'id', s.id,
          'item_id', s.item_id,
          'item_name', ip.name,
          'is_primary', s.is_primary,
          'supplier_sku', s.supplier_sku,
          'lead_time_days', s.lead_time_days,
          'minimum_order_quantity', s.minimum_order_quantity,
          'purchase_price', s.purchase_price,
          'currency_code', s.currency_code
        ) AS item
        FROM public.warehouse_item_suppliers s
        JOIN public.inventory_products ip ON ip.id = s.item_id
        WHERE s.party_id = p.id AND s.organization_id = p.organization_id
          AND s.deleted_at IS NULL AND ip.deleted_at IS NULL
        ORDER BY s.is_primary DESC, ip.name
        LIMIT 50
      ) items
    ), '[]'::jsonb),
    'recent_documents', coalesce((
      SELECT jsonb_agg(doc ORDER BY doc ->> 'created_at' DESC)
      FROM (
        SELECT jsonb_build_object(
          'id', h.id,
          'branch_id', h.branch_id,
          'status', h.status,
          'document_type_code', h.document_type_code,
          'document_number', h.document_number,
          'draft_number', h.draft_number,
          'route_key', h.route_key,
          'document_date', h.document_date,
          'total_value', h.total_value,
          'currency', h.currency,
          'created_at', h.created_at
        ) AS doc
        FROM public.inventory_movement_headers h
        WHERE h.organization_id = p.organization_id
          AND h.counterparty_id IN (SELECT ids.id FROM party_ids ids)
          AND h.deleted_at IS NULL
        ORDER BY h.created_at DESC
        LIMIT 10
      ) docs
    ), '[]'::jsonb),
    'counts', jsonb_build_object(
      'contacts', (
        SELECT count(*) FROM public.crm_party_contacts l
        WHERE l.party_id = p.id AND l.organization_id = p.organization_id AND l.deleted_at IS NULL
      ),
      'addresses', (
        SELECT count(*) FROM public.crm_party_addresses a
        WHERE a.party_id = p.id AND a.organization_id = p.organization_id AND a.deleted_at IS NULL
      ),
      'supplied_items', (
        SELECT count(*) FROM public.warehouse_item_suppliers s
        WHERE s.party_id = p.id AND s.organization_id = p.organization_id AND s.deleted_at IS NULL
      ),
      'documents', (
        SELECT count(*) FROM public.inventory_movement_headers h
        WHERE h.organization_id = p.organization_id
          AND h.counterparty_id IN (SELECT ids.id FROM party_ids ids)
          AND h.deleted_at IS NULL
      )
    )
  )
  FROM public.crm_parties p
  WHERE p.id = p_party
    AND p.organization_id = p_org
    AND p.deleted_at IS NULL;
$$;

CREATE OR REPLACE FUNCTION public.crm_party_usage(
  p_org uuid,
  p_party uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $$
  WITH party_ids AS (
    SELECT p_party::text AS id
    UNION ALL
    SELECT m.id::text
    FROM public.crm_parties m
    WHERE m.organization_id = p_org AND m.merged_into_party_id = p_party
  )
  SELECT jsonb_build_object(
    'supplied_items', (
      SELECT count(*) FROM public.warehouse_item_suppliers s
      WHERE s.party_id = p_party AND s.organization_id = p_org AND s.deleted_at IS NULL
    ),
    'documents', (
      SELECT count(*) FROM public.inventory_movement_headers h
      WHERE h.organization_id = p_org AND h.counterparty_id IN (SELECT ids.id FROM party_ids ids)
        AND h.deleted_at IS NULL
    ),
    'draft_documents', (
      SELECT count(*) FROM public.inventory_movement_headers h
      WHERE h.organization_id = p_org AND h.counterparty_id IN (SELECT ids.id FROM party_ids ids)
        AND h.deleted_at IS NULL AND h.status = 'draft'
    ),
    'default_receipt_supplier', EXISTS (
      SELECT 1 FROM public.inventory_settings s
      WHERE s.organization_id = p_org AND s.svwms_default_counterparty_id = p_party
    )
  );
$$;

-- ---------------------------------------------------------------------------
-- 7. Nowy kontrahent z nowymi polami i rachunkami
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.crm_create_party(uuid, jsonb, text[], jsonb, jsonb);

CREATE OR REPLACE FUNCTION public.crm_create_party(
  p_org uuid,
  p_party jsonb,
  p_roles text[],
  p_addresses jsonb DEFAULT '[]'::jsonb,
  p_contacts jsonb DEFAULT '[]'::jsonb,
  p_bank_accounts jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_id uuid := gen_random_uuid();
  v_user uuid := auth.uid();
  v_number integer;
  v_item jsonb;
  v_has_default boolean := false;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'crm_forbidden' USING ERRCODE = '42501';
  END IF;
  IF coalesce(array_length(p_roles, 1), 0) = 0 THEN
    RAISE EXCEPTION 'crm_roles_required' USING ERRCODE = 'P0001';
  END IF;

  v_number := public.reserve_organization_entity_number(p_org, 'crm_party', v_id);

  INSERT INTO public.crm_parties (
    id, organization_id, counterparty_number, party_kind, display_name, legal_name,
    tax_id, vat_id, regon, krs, email, phone, website, logo_storage_path, status, notes,
    account_manager_user_id, country_code, default_payment_days, default_currency, tags,
    created_by, updated_by
  )
  VALUES (
    v_id, p_org, v_number,
    coalesce(p_party ->> 'party_kind', 'organization'),
    p_party ->> 'display_name',
    p_party ->> 'legal_name',
    p_party ->> 'tax_id',
    p_party ->> 'vat_id',
    p_party ->> 'regon',
    p_party ->> 'krs',
    p_party ->> 'email',
    p_party ->> 'phone',
    p_party ->> 'website',
    p_party ->> 'logo_storage_path',
    coalesce(p_party ->> 'status', 'active'),
    p_party ->> 'notes',
    nullif(p_party ->> 'account_manager_user_id', '')::uuid,
    coalesce(nullif(upper(p_party ->> 'country_code'), ''), 'PL'),
    nullif(p_party ->> 'default_payment_days', '')::integer,
    nullif(upper(p_party ->> 'default_currency'), ''),
    coalesce(
      ARRAY(SELECT jsonb_array_elements_text(coalesce(p_party -> 'tags', '[]'::jsonb))),
      '{}'
    ),
    v_user, v_user
  );

  INSERT INTO public.crm_party_roles (organization_id, party_id, role)
  SELECT DISTINCT p_org, v_id, r
  FROM unnest(p_roles) AS r;

  -- Adresy: pierwszy oznaczony jako domyślny zostaje domyślnym.
  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_addresses, '[]'::jsonb))
  LOOP
    PERFORM public.crm_save_party_address(
      p_org, v_id, NULL,
      v_item || jsonb_build_object(
        'is_default', NOT v_has_default AND coalesce((v_item ->> 'is_default')::boolean, false)
      )
    );
    v_has_default := v_has_default OR coalesce((v_item ->> 'is_default')::boolean, false);
  END LOOP;

  -- Osoby: istniejący kontakt (contact_id), pracownik (user_id) albo nowa
  -- osoba (contact: {...}).
  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_contacts, '[]'::jsonb))
  LOOP
    IF v_item ? 'contact_id' THEN
      PERFORM public.crm_link_party_contact(
        p_org, v_id, (v_item ->> 'contact_id')::uuid,
        coalesce(v_item ->> 'relationship_type', 'primary'),
        coalesce((v_item ->> 'is_primary')::boolean, false),
        nullif(v_item ->> 'notes', '')
      );
    ELSIF v_item ? 'user_id' THEN
      PERFORM public.crm_link_member_to_party(
        p_org, v_id, (v_item ->> 'user_id')::uuid,
        coalesce(v_item ->> 'relationship_type', 'primary'),
        coalesce((v_item ->> 'is_primary')::boolean, false)
      );
    ELSIF v_item ? 'contact' THEN
      PERFORM public.crm_create_party_contact(
        p_org, v_id, v_item -> 'contact',
        coalesce(v_item ->> 'relationship_type', 'primary'),
        coalesce((v_item ->> 'is_primary')::boolean, false)
      );
    END IF;
  END LOOP;

  -- Rachunki: pierwszy oznaczony jako domyślny zostaje domyślnym.
  v_has_default := false;
  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_bank_accounts, '[]'::jsonb))
  LOOP
    PERFORM public.crm_save_party_bank_account(
      p_org, v_id, NULL,
      v_item || jsonb_build_object(
        'is_default', NOT v_has_default AND coalesce((v_item ->> 'is_default')::boolean, false)
      )
    );
    v_has_default := v_has_default OR coalesce((v_item ->> 'is_default')::boolean, false);
  END LOOP;

  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Uprawnienia do funkcji
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.crm_normalize_tax_id(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_save_party_bank_account(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_registry_take_quota(uuid, text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_find_party_duplicates(uuid, text, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_merge_parties(uuid, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_party_card(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_party_usage(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_create_party(uuid, jsonb, text[], jsonb, jsonb, jsonb) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.crm_normalize_tax_id(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_save_party_bank_account(uuid, uuid, uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_registry_take_quota(uuid, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_find_party_duplicates(uuid, text, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_merge_parties(uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_party_card(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_party_usage(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_create_party(uuid, jsonb, text[], jsonb, jsonb, jsonb) TO authenticated;
