-- =============================================================================
-- CRM, etap 0: integralność danych, operacje w jednej transakcji, wyszukiwanie.
--
--   1. Unikalność tylko dla aktywnych rekordów: osoba przy firmie i dostawca
--      produktu. Usunięty (deleted_at) wpis nie blokuje już ponownego dodania.
--   2. Klucze złożone (organization_id, id): rola, osoba, adres i dostawca
--      produktu wskazują kontrahenta (i osobę) z tej samej organizacji.
--   3. Dostawca produktu musi mieć rolę „dostawca”; FORCE RLS na
--      warehouse_item_suppliers jak na pozostałych tabelach CRM.
--   4. Funkcje, które robią kilka zapisów naraz w jednej transakcji:
--      crm_create_party, crm_set_party_roles, crm_link_party_contact,
--      warehouse_add_item_supplier, warehouse_set_item_supplier_primary.
--      Wszystkie są SECURITY INVOKER: RLS i uprawnienia działają jak przy
--      zapisach z aplikacji.
--   5. crm_lookup_party_by_number: kontrahent z adresem po numerze, jednym
--      zapytaniem (PZ i inne pola „numer kontrahenta”).
--   6. Kolumny search_text z indeksem trigramowym dla wyszukiwania na listach.
--
-- Błędy zgłaszane przez funkcje mają stałe kody w treści (crm_…), które
-- aplikacja tłumaczy na komunikaty dla użytkownika.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Unikalność tylko dla aktywnych rekordów
-- ---------------------------------------------------------------------------

ALTER TABLE public.crm_party_contacts
  DROP CONSTRAINT IF EXISTS crm_party_contacts_party_id_contact_id_relationship_type_key;
CREATE UNIQUE INDEX IF NOT EXISTS crm_party_contacts_active_unique
  ON public.crm_party_contacts (party_id, contact_id, relationship_type)
  WHERE deleted_at IS NULL;

ALTER TABLE public.warehouse_item_suppliers
  DROP CONSTRAINT IF EXISTS warehouse_item_suppliers_item_id_party_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS warehouse_item_suppliers_active_unique
  ON public.warehouse_item_suppliers (item_id, party_id)
  WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- 2. Klucze złożone (organization_id, id)
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'crm_parties_org_id_unique'
  ) THEN
    ALTER TABLE public.crm_parties
      ADD CONSTRAINT crm_parties_org_id_unique UNIQUE (organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_party_roles_org_party_fkey') THEN
    ALTER TABLE public.crm_party_roles
      ADD CONSTRAINT crm_party_roles_org_party_fkey
      FOREIGN KEY (organization_id, party_id)
      REFERENCES public.crm_parties (organization_id, id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_party_contacts_org_party_fkey') THEN
    ALTER TABLE public.crm_party_contacts
      ADD CONSTRAINT crm_party_contacts_org_party_fkey
      FOREIGN KEY (organization_id, party_id)
      REFERENCES public.crm_parties (organization_id, id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_party_contacts_org_contact_fkey') THEN
    ALTER TABLE public.crm_party_contacts
      ADD CONSTRAINT crm_party_contacts_org_contact_fkey
      FOREIGN KEY (organization_id, contact_id)
      REFERENCES public.crm_contacts (organization_id, id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_party_addresses_org_party_fkey') THEN
    ALTER TABLE public.crm_party_addresses
      ADD CONSTRAINT crm_party_addresses_org_party_fkey
      FOREIGN KEY (organization_id, party_id)
      REFERENCES public.crm_parties (organization_id, id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_item_suppliers_org_party_fkey') THEN
    ALTER TABLE public.warehouse_item_suppliers
      ADD CONSTRAINT warehouse_item_suppliers_org_party_fkey
      FOREIGN KEY (organization_id, party_id)
      REFERENCES public.crm_parties (organization_id, id) ON DELETE RESTRICT;
  END IF;
END;
$$;

-- Indeks dla klucza created_by (doradca Supabase).
CREATE INDEX IF NOT EXISTS warehouse_item_suppliers_created_by_idx
  ON public.warehouse_item_suppliers (created_by);

-- ---------------------------------------------------------------------------
-- 3. Dostawca produktu ma rolę „dostawca”; FORCE RLS
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.warehouse_item_supplier_requires_supplier_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.crm_party_roles r
    WHERE r.party_id = NEW.party_id
      AND r.organization_id = NEW.organization_id
      AND r.role = 'supplier'
  ) THEN
    RAISE EXCEPTION 'crm_party_not_supplier' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS warehouse_item_suppliers_supplier_role ON public.warehouse_item_suppliers;
CREATE TRIGGER warehouse_item_suppliers_supplier_role
  BEFORE INSERT OR UPDATE OF party_id ON public.warehouse_item_suppliers
  FOR EACH ROW
  EXECUTE FUNCTION public.warehouse_item_supplier_requires_supplier_role();

ALTER TABLE public.warehouse_item_suppliers FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 4. Operacje w jednej transakcji
-- ---------------------------------------------------------------------------

-- Nowy kontrahent z numerem i rolami. Gdy cokolwiek się nie uda, nie zostaje
-- ani kontrahent, ani zarezerwowany numer.
CREATE OR REPLACE FUNCTION public.crm_create_party(
  p_org uuid,
  p_party jsonb,
  p_roles text[]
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
    v_user, v_user
  );

  INSERT INTO public.crm_party_roles (organization_id, party_id, role)
  SELECT DISTINCT p_org, v_id, r
  FROM unnest(p_roles) AS r;

  RETURN v_id;
END;
$$;

-- Ustawia role kontrahenta na podaną listę: dodaje brakujące, usuwa zbędne.
CREATE OR REPLACE FUNCTION public.crm_set_party_roles(
  p_org uuid,
  p_party uuid,
  p_roles text[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
BEGIN
  IF coalesce(array_length(p_roles, 1), 0) = 0 THEN
    RAISE EXCEPTION 'crm_roles_required' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.crm_parties p
    WHERE p.id = p_party AND p.organization_id = p_org AND p.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'crm_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT ('supplier' = ANY (p_roles)) AND EXISTS (
    SELECT 1 FROM public.warehouse_item_suppliers s
    WHERE s.party_id = p_party AND s.organization_id = p_org AND s.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'crm_supplier_in_use' USING ERRCODE = 'P0001';
  END IF;

  DELETE FROM public.crm_party_roles r
  WHERE r.party_id = p_party
    AND r.organization_id = p_org
    AND NOT (r.role = ANY (p_roles));

  INSERT INTO public.crm_party_roles (organization_id, party_id, role)
  SELECT DISTINCT p_org, p_party, r
  FROM unnest(p_roles) AS r
  ON CONFLICT (party_id, role) DO NOTHING;
END;
$$;

-- Podpina osobę do kontrahenta. Ta sama osoba w tej samej roli: aktualizuje
-- wpis zamiast błędu. „Główna osoba”: zdejmuje flagę z poprzedniej.
CREATE OR REPLACE FUNCTION public.crm_link_party_contact(
  p_org uuid,
  p_party uuid,
  p_contact uuid,
  p_relationship text,
  p_is_primary boolean,
  p_notes text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_is_primary THEN
    UPDATE public.crm_party_contacts
    SET is_primary = false
    WHERE organization_id = p_org
      AND party_id = p_party
      AND is_primary
      AND deleted_at IS NULL;
  END IF;

  UPDATE public.crm_party_contacts
  SET is_primary = coalesce(p_is_primary, false),
      notes = coalesce(p_notes, notes)
  WHERE organization_id = p_org
    AND party_id = p_party
    AND contact_id = p_contact
    AND relationship_type = p_relationship
    AND deleted_at IS NULL
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    INSERT INTO public.crm_party_contacts (
      organization_id, party_id, contact_id, relationship_type, is_primary, notes
    )
    VALUES (p_org, p_party, p_contact, p_relationship, coalesce(p_is_primary, false), p_notes)
    RETURNING id INTO v_id;
  END IF;

  RETURN v_id;
END;
$$;

-- Dostawca produktu z warunkami zakupu. „Główny dostawca”: zdejmuje flagę
-- z poprzedniego w tej samej transakcji.
CREATE OR REPLACE FUNCTION public.warehouse_add_item_supplier(
  p_org uuid,
  p_item uuid,
  p_party uuid,
  p_is_primary boolean,
  p_supplier_sku text,
  p_lead_time_days integer,
  p_minimum_order_quantity numeric,
  p_purchase_price numeric,
  p_currency_code text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_id uuid;
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'crm_forbidden' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.warehouse_item_suppliers s
    WHERE s.organization_id = p_org AND s.item_id = p_item AND s.party_id = p_party
      AND s.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'crm_item_supplier_exists' USING ERRCODE = 'P0001';
  END IF;

  IF p_is_primary THEN
    UPDATE public.warehouse_item_suppliers
    SET is_primary = false
    WHERE organization_id = p_org AND item_id = p_item AND is_primary AND deleted_at IS NULL;
  END IF;

  INSERT INTO public.warehouse_item_suppliers (
    organization_id, item_id, party_id, is_primary, supplier_sku, lead_time_days,
    minimum_order_quantity, purchase_price, currency_code, created_by
  )
  VALUES (
    p_org, p_item, p_party, coalesce(p_is_primary, false), p_supplier_sku, p_lead_time_days,
    p_minimum_order_quantity, p_purchase_price, p_currency_code, v_user
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- Ustawia jednego głównego dostawcę produktu.
CREATE OR REPLACE FUNCTION public.warehouse_set_item_supplier_primary(
  p_org uuid,
  p_item uuid,
  p_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.warehouse_item_suppliers s
    WHERE s.id = p_id AND s.organization_id = p_org AND s.item_id = p_item
      AND s.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'crm_not_found' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.warehouse_item_suppliers
  SET is_primary = false
  WHERE organization_id = p_org AND item_id = p_item AND is_primary AND id <> p_id
    AND deleted_at IS NULL;

  UPDATE public.warehouse_item_suppliers
  SET is_primary = true
  WHERE id = p_id AND organization_id = p_org;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Kontrahent po numerze, jednym zapytaniem
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.crm_lookup_party_by_number(
  p_org uuid,
  p_number integer
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $$
  SELECT jsonb_build_object(
    'id', p.id,
    'counterparty_number', p.counterparty_number,
    'display_name', p.display_name,
    'legal_name', p.legal_name,
    'tax_id', p.tax_id,
    'email', p.email,
    'phone', p.phone,
    'status', p.status,
    'address', (
      SELECT to_jsonb(a) - 'organization_id' - 'created_at' - 'updated_at' - 'deleted_at'
      FROM public.crm_party_addresses a
      WHERE a.party_id = p.id AND a.organization_id = p.organization_id AND a.deleted_at IS NULL
      ORDER BY
        a.is_default DESC,
        (a.address_type = 'registered') DESC,
        (a.address_type = 'billing') DESC,
        a.created_at
      LIMIT 1
    )
  )
  FROM public.crm_parties p
  WHERE p.organization_id = p_org
    AND p.counterparty_number = p_number
    AND p.deleted_at IS NULL;
$$;

REVOKE ALL ON FUNCTION public.crm_create_party(uuid, jsonb, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_set_party_roles(uuid, uuid, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_link_party_contact(uuid, uuid, uuid, text, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.warehouse_add_item_supplier(uuid, uuid, uuid, boolean, text, integer, numeric, numeric, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.warehouse_set_item_supplier_primary(uuid, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_lookup_party_by_number(uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.warehouse_item_supplier_requires_supplier_role() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.crm_create_party(uuid, jsonb, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_set_party_roles(uuid, uuid, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_link_party_contact(uuid, uuid, uuid, text, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.warehouse_add_item_supplier(uuid, uuid, uuid, boolean, text, integer, numeric, numeric, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.warehouse_set_item_supplier_primary(uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_lookup_party_by_number(uuid, integer) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Wyszukiwanie na listach przez indeks trigramowy
-- ---------------------------------------------------------------------------
-- Istniejące indeksy wyrażeniowe (crm_parties_search_trgm_idx,
-- crm_contacts_search_trgm_idx) zostają dla wyszukiwarki globalnej.

ALTER TABLE public.crm_parties
  ADD COLUMN IF NOT EXISTS search_text text
  GENERATED ALWAYS AS (
    coalesce(display_name, '') || ' ' || coalesce(legal_name, '') || ' ' ||
    coalesce(tax_id, '') || ' ' || coalesce(vat_id, '') || ' ' ||
    coalesce(email, '') || ' ' || coalesce(phone, '')
  ) STORED;

CREATE INDEX IF NOT EXISTS crm_parties_search_text_trgm_idx
  ON public.crm_parties USING gin (search_text extensions.gin_trgm_ops)
  WHERE deleted_at IS NULL;

ALTER TABLE public.crm_contacts
  ADD COLUMN IF NOT EXISTS search_text text
  GENERATED ALWAYS AS (
    coalesce(display_name, '') || ' ' || coalesce(first_name, '') || ' ' ||
    coalesce(last_name, '') || ' ' || coalesce(email, '') || ' ' ||
    coalesce(phone, '') || ' ' || coalesce(mobile, '') || ' ' || coalesce(job_title, '')
  ) STORED;

CREATE INDEX IF NOT EXISTS crm_contacts_search_text_trgm_idx
  ON public.crm_contacts USING gin (search_text extensions.gin_trgm_ops)
  WHERE deleted_at IS NULL;
