-- =============================================================================
-- CRM, etap 1: karta kontrahenta, osoby w obie strony, pracownicy, opiekun,
-- archiwum.
--
--   1. Opiekun kontrahenta (account_manager_user_id): pracownik organizacji.
--   2. Indeks dokumentów magazynowych po kontrahencie (karta kontrahenta).
--   3. crm_party_card: cała karta kontrahenta jednym zapytaniem: dane, role,
--      opiekun, osoby, adresy, dostarczane produkty, ostatnie dokumenty,
--      liczniki.
--   4. crm_party_usage: gdzie kontrahent jest używany (przed archiwizacją).
--   5. Osoby: edycja powiązania, nowa osoba od razu przy kontrahencie,
--      pracownik jako osoba kontrahenta (kontakt tworzy się sam), wyszukiwanie
--      pracowników.
--   6. Adresy: dodanie i edycja jedną funkcją, jeden adres domyślny.
--   7. crm_create_party: od razu z adresami, osobami i pracownikami.
--
-- Archiwum to status „archived” (deleted_at zostaje puste), więc kontrahenta
-- da się przywrócić. Funkcje są SECURITY INVOKER, poza dwiema, które muszą
-- czytać listę członków organizacji (organization_members widzą tylko osoby
-- z uprawnieniem members.read): crm_ensure_member_contact i
-- crm_search_org_members. Obie same sprawdzają członkostwo i uprawnienia CRM.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Opiekun kontrahenta
-- ---------------------------------------------------------------------------

ALTER TABLE public.crm_parties
  ADD COLUMN IF NOT EXISTS account_manager_user_id uuid
  REFERENCES public.users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS crm_parties_account_manager_idx
  ON public.crm_parties (account_manager_user_id)
  WHERE account_manager_user_id IS NOT NULL AND deleted_at IS NULL;

-- Opiekun musi być aktywnym członkiem organizacji kontrahenta. DEFINER, bo
-- osoba bez members.read nie widzi cudzych członkostw.
CREATE OR REPLACE FUNCTION public.crm_party_account_manager_is_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  IF NEW.account_manager_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.organization_members m
    WHERE m.organization_id = NEW.organization_id
      AND m.user_id = NEW.account_manager_user_id
      AND m.status = 'active'
      AND m.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'crm_not_member' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS crm_parties_account_manager_member ON public.crm_parties;
CREATE TRIGGER crm_parties_account_manager_member
  BEFORE INSERT OR UPDATE OF account_manager_user_id ON public.crm_parties
  FOR EACH ROW
  EXECUTE FUNCTION public.crm_party_account_manager_is_member();

-- ---------------------------------------------------------------------------
-- 2. Dokumenty magazynowe po kontrahencie
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS inventory_movement_headers_counterparty_idx
  ON public.inventory_movement_headers (organization_id, counterparty_id, created_at DESC)
  WHERE counterparty_id IS NOT NULL AND deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- 3. Karta kontrahenta jednym zapytaniem
-- ---------------------------------------------------------------------------
-- RLS działa jak przy zwykłych zapytaniach: osoby bez crm.contacts.read nie
-- zobaczą osób, a dokumenty tylko z oddziałów, do których jest dostęp.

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
          AND h.counterparty_id = p.id::text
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
        WHERE h.organization_id = p.organization_id AND h.counterparty_id = p.id::text
          AND h.deleted_at IS NULL
      )
    )
  )
  FROM public.crm_parties p
  WHERE p.id = p_party
    AND p.organization_id = p_org
    AND p.deleted_at IS NULL;
$$;

-- ---------------------------------------------------------------------------
-- 4. Gdzie kontrahent jest używany
-- ---------------------------------------------------------------------------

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
  SELECT jsonb_build_object(
    'supplied_items', (
      SELECT count(*) FROM public.warehouse_item_suppliers s
      WHERE s.party_id = p_party AND s.organization_id = p_org AND s.deleted_at IS NULL
    ),
    'documents', (
      SELECT count(*) FROM public.inventory_movement_headers h
      WHERE h.organization_id = p_org AND h.counterparty_id = p_party::text
        AND h.deleted_at IS NULL
    ),
    'draft_documents', (
      SELECT count(*) FROM public.inventory_movement_headers h
      WHERE h.organization_id = p_org AND h.counterparty_id = p_party::text
        AND h.deleted_at IS NULL AND h.status = 'draft'
    ),
    'default_receipt_supplier', EXISTS (
      SELECT 1 FROM public.inventory_settings s
      WHERE s.organization_id = p_org AND s.svwms_default_counterparty_id = p_party
    )
  );
$$;

-- ---------------------------------------------------------------------------
-- 5. Osoby
-- ---------------------------------------------------------------------------

-- Zmiana roli, „głównej osoby” i notatki przy istniejącym powiązaniu.
CREATE OR REPLACE FUNCTION public.crm_update_party_contact(
  p_org uuid,
  p_link uuid,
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
  v_party uuid;
BEGIN
  SELECT l.party_id INTO v_party
  FROM public.crm_party_contacts l
  WHERE l.id = p_link AND l.organization_id = p_org AND l.deleted_at IS NULL;

  IF v_party IS NULL THEN
    RAISE EXCEPTION 'crm_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_is_primary THEN
    UPDATE public.crm_party_contacts
    SET is_primary = false
    WHERE organization_id = p_org AND party_id = v_party AND is_primary
      AND id <> p_link AND deleted_at IS NULL;
  END IF;

  UPDATE public.crm_party_contacts
  SET relationship_type = coalesce(p_relationship, relationship_type),
      is_primary = coalesce(p_is_primary, is_primary),
      notes = p_notes
  WHERE id = p_link AND organization_id = p_org;

  RETURN v_party;
END;
$$;

-- Nowa osoba od razu podpięta do kontrahenta, w jednej transakcji.
CREATE OR REPLACE FUNCTION public.crm_create_party_contact(
  p_org uuid,
  p_party uuid,
  p_contact jsonb,
  p_relationship text,
  p_is_primary boolean
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_contact uuid := gen_random_uuid();
  v_first text := nullif(trim(p_contact ->> 'first_name'), '');
  v_last text := nullif(trim(p_contact ->> 'last_name'), '');
  v_name text;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'crm_forbidden' USING ERRCODE = '42501';
  END IF;

  v_name := coalesce(
    nullif(trim(p_contact ->> 'display_name'), ''),
    nullif(trim(concat_ws(' ', v_first, v_last)), '')
  );
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'crm_invalid' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.crm_contacts (
    id, organization_id, visibility_scope, first_name, last_name, display_name,
    email, phone, mobile, job_title, notes, created_by, updated_by
  )
  VALUES (
    v_contact, p_org, 'organization', v_first, v_last, v_name,
    nullif(trim(p_contact ->> 'email'), ''),
    nullif(trim(p_contact ->> 'phone'), ''),
    nullif(trim(p_contact ->> 'mobile'), ''),
    nullif(trim(p_contact ->> 'job_title'), ''),
    nullif(trim(p_contact ->> 'notes'), ''),
    v_user, v_user
  );

  PERFORM public.crm_link_party_contact(
    p_org, p_party, v_contact, coalesce(p_relationship, 'primary'), coalesce(p_is_primary, false), NULL
  );

  RETURN v_contact;
END;
$$;

-- Kontakt pracownika: zwraca istniejący albo tworzy go z danych konta.
-- DEFINER, bo osoba z prawem edycji kontrahenta nie musi mieć prawa
-- dodawania kontaktów ani wglądu w listę członków.
CREATE OR REPLACE FUNCTION public.crm_ensure_member_contact(
  p_org uuid,
  p_user uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_contact uuid;
  v_first text;
  v_last text;
  v_email text;
BEGIN
  IF v_caller IS NULL
     OR NOT public.is_org_member(p_org)
     OR NOT (
       public.has_permission(p_org, 'crm.parties.update')
       OR public.has_permission(p_org, 'crm.contacts.create')
     ) THEN
    RAISE EXCEPTION 'crm_forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT u.first_name, u.last_name, u.email
  INTO v_first, v_last, v_email
  FROM public.organization_members m
  JOIN public.users u ON u.id = m.user_id
  WHERE m.organization_id = p_org
    AND m.user_id = p_user
    AND m.status = 'active'
    AND m.deleted_at IS NULL
    AND u.deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'crm_not_member' USING ERRCODE = 'P0001';
  END IF;

  SELECT c.id INTO v_contact
  FROM public.crm_contacts c
  WHERE c.organization_id = p_org AND c.linked_user_id = p_user AND c.deleted_at IS NULL;

  IF v_contact IS NOT NULL THEN
    RETURN v_contact;
  END IF;

  INSERT INTO public.crm_contacts (
    organization_id, linked_user_id, visibility_scope, first_name, last_name,
    display_name, email, created_by, updated_by
  )
  VALUES (
    p_org, p_user, 'organization', v_first, v_last,
    coalesce(nullif(trim(concat_ws(' ', v_first, v_last)), ''), v_email, 'Pracownik'),
    v_email, v_caller, v_caller
  )
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_contact;

  -- Równoległe wywołanie zdążyło utworzyć kontakt.
  IF v_contact IS NULL THEN
    SELECT c.id INTO v_contact
    FROM public.crm_contacts c
    WHERE c.organization_id = p_org AND c.linked_user_id = p_user AND c.deleted_at IS NULL;
  END IF;

  RETURN v_contact;
END;
$$;

-- Pracownik jako osoba kontrahenta.
CREATE OR REPLACE FUNCTION public.crm_link_member_to_party(
  p_org uuid,
  p_party uuid,
  p_user uuid,
  p_relationship text,
  p_is_primary boolean
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_contact uuid;
BEGIN
  v_contact := public.crm_ensure_member_contact(p_org, p_user);
  PERFORM public.crm_link_party_contact(
    p_org, p_party, v_contact, coalesce(p_relationship, 'primary'), coalesce(p_is_primary, false), NULL
  );
  RETURN v_contact;
END;
$$;

-- Pracownicy do wyboru (osoba kontrahenta, opiekun). Te same dane, które
-- członkowie organizacji widzą już w tabeli users.
CREATE OR REPLACE FUNCTION public.crm_search_org_members(
  p_org uuid,
  p_query text,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  user_id uuid,
  display_name text,
  email text,
  avatar_url text,
  contact_id uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT
    u.id,
    coalesce(nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''), u.email),
    u.email,
    u.avatar_url,
    c.id
  FROM public.organization_members m
  JOIN public.users u ON u.id = m.user_id AND u.deleted_at IS NULL
  LEFT JOIN public.crm_contacts c
    ON c.organization_id = m.organization_id AND c.linked_user_id = u.id AND c.deleted_at IS NULL
  WHERE m.organization_id = p_org
    AND m.status = 'active'
    AND m.deleted_at IS NULL
    AND public.is_org_member(p_org)
    AND (
      public.has_permission(p_org, 'crm.parties.read')
      OR public.has_permission(p_org, 'crm.contacts.read')
    )
    AND (
      coalesce(trim(p_query), '') = ''
      OR concat_ws(' ', u.first_name, u.last_name, u.email)
         ILIKE '%' || replace(replace(replace(trim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%'
    )
  ORDER BY 2
  LIMIT least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

-- ---------------------------------------------------------------------------
-- 6. Adresy
-- ---------------------------------------------------------------------------

-- Dodaje (p_address_id NULL) albo zmienia adres. Adres domyślny zdejmuje
-- flagę z poprzedniego.
CREATE OR REPLACE FUNCTION public.crm_save_party_address(
  p_org uuid,
  p_party uuid,
  p_address_id uuid,
  p_address jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_id uuid;
  v_default boolean := coalesce((p_address ->> 'is_default')::boolean, false);
BEGIN
  IF v_default THEN
    UPDATE public.crm_party_addresses
    SET is_default = false
    WHERE organization_id = p_org AND party_id = p_party AND is_default
      AND deleted_at IS NULL AND id IS DISTINCT FROM p_address_id;
  END IF;

  IF p_address_id IS NULL THEN
    INSERT INTO public.crm_party_addresses (
      organization_id, party_id, address_type, is_default, country, city,
      postal_code, street, building_number, unit_number, region
    )
    VALUES (
      p_org, p_party,
      coalesce(p_address ->> 'address_type', 'registered'),
      v_default,
      nullif(trim(p_address ->> 'country'), ''),
      nullif(trim(p_address ->> 'city'), ''),
      nullif(trim(p_address ->> 'postal_code'), ''),
      nullif(trim(p_address ->> 'street'), ''),
      nullif(trim(p_address ->> 'building_number'), ''),
      nullif(trim(p_address ->> 'unit_number'), ''),
      nullif(trim(p_address ->> 'region'), '')
    )
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.crm_party_addresses
    SET address_type = coalesce(p_address ->> 'address_type', address_type),
        is_default = v_default,
        country = nullif(trim(p_address ->> 'country'), ''),
        city = nullif(trim(p_address ->> 'city'), ''),
        postal_code = nullif(trim(p_address ->> 'postal_code'), ''),
        street = nullif(trim(p_address ->> 'street'), ''),
        building_number = nullif(trim(p_address ->> 'building_number'), ''),
        unit_number = nullif(trim(p_address ->> 'unit_number'), ''),
        region = nullif(trim(p_address ->> 'region'), ''),
        updated_at = now()
    WHERE id = p_address_id AND organization_id = p_org AND party_id = p_party
      AND deleted_at IS NULL
    RETURNING id INTO v_id;

    IF v_id IS NULL THEN
      RAISE EXCEPTION 'crm_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Nowy kontrahent z adresami, osobami i pracownikami
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.crm_create_party(uuid, jsonb, text[]);

CREATE OR REPLACE FUNCTION public.crm_create_party(
  p_org uuid,
  p_party jsonb,
  p_roles text[],
  p_addresses jsonb DEFAULT '[]'::jsonb,
  p_contacts jsonb DEFAULT '[]'::jsonb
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
    account_manager_user_id, created_by, updated_by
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

  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Uprawnienia do funkcji
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.crm_party_account_manager_is_member() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_party_card(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_party_usage(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_update_party_contact(uuid, uuid, text, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_create_party_contact(uuid, uuid, jsonb, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_ensure_member_contact(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_link_member_to_party(uuid, uuid, uuid, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_search_org_members(uuid, text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_save_party_address(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_create_party(uuid, jsonb, text[], jsonb, jsonb) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.crm_party_card(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_party_usage(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_update_party_contact(uuid, uuid, text, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_create_party_contact(uuid, uuid, jsonb, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_ensure_member_contact(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_link_member_to_party(uuid, uuid, uuid, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_search_org_members(uuid, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_save_party_address(uuid, uuid, uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_create_party(uuid, jsonb, text[], jsonb, jsonb) TO authenticated;
