-- =============================================================================
-- CRM, etap 4: ustawienia, import i eksport, pulpit.
--
--   1. Nowe uprawnienie crm.settings.manage (właściciel ma je przez crm.*).
--   2. crm_settings: jedna linia na organizację. Domyślne role nowego
--      kontrahenta, domyślna widoczność nowej osoby, słownik tagów, własne
--      role osób przy kontrahencie oraz to, kto widzi kontakty prywatne
--      i oddziałowe. Brak wiersza oznacza wartości domyślne.
--   3. Własne role osób: relationship_type przyjmuje też klucze „x_…”
--      zdefiniowane w ustawieniach.
--   4. Widoczność kontaktów: kontakty prywatne mogą widzieć zarządzający CRM,
--      a oddziałowe cała organizacja, jeśli tak ustawiono.
--   5. crm_import_parties i crm_import_contacts: import wierszy z CSV
--      w jednej transakcji, błędny wiersz nie przerywa reszty.
--   6. crm_dashboard: dane do pulpitu CRM jednym zapytaniem.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Uprawnienie crm.settings.manage
-- ---------------------------------------------------------------------------

INSERT INTO public.permissions (slug, name, category, action, description)
VALUES (
  'crm.settings.manage',
  'CRM Settings Manage',
  'crm',
  'settings.manage',
  'Change CRM settings: default roles, tags, contact roles and visibility'
)
ON CONFLICT (slug) DO NOTHING;

-- Nowy slug: posiadacze crm.* potrzebują przeliczenia. Nikt nie dostaje go
-- osobnym wpisem, więc kompilator nie zobaczy go z dwóch źródeł.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT user_id, organization_id
    FROM public.user_effective_permissions
    WHERE permission_slug = 'crm.*'
  LOOP
    PERFORM public.compile_user_permissions(r.user_id, r.organization_id);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Ustawienia CRM
-- ---------------------------------------------------------------------------

-- Własne role osób: [{ "key": "x_serwis", "label": "Serwis" }, ...].
CREATE OR REPLACE FUNCTION public.crm_valid_contact_roles(p_roles jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT jsonb_typeof(p_roles) = 'array'
    AND jsonb_array_length(p_roles) <= 30
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_roles) AS e
      WHERE jsonb_typeof(e) <> 'object'
        OR coalesce(e ->> 'key', '') !~ '^x_[a-z0-9_]{1,40}$'
        OR char_length(btrim(coalesce(e ->> 'label', ''))) NOT BETWEEN 1 AND 60
    )
    AND (
      SELECT count(DISTINCT e ->> 'key') = count(*)
      FROM jsonb_array_elements(p_roles) AS e
    );
$$;

CREATE TABLE IF NOT EXISTS public.crm_settings (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- Id wiersza dla dziennika zmian (audit.record_changes.record_id).
  id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  default_party_roles text[] NOT NULL DEFAULT '{client}',
  default_contact_visibility text NOT NULL DEFAULT 'organization',
  tags text[] NOT NULL DEFAULT '{}',
  contact_roles jsonb NOT NULL DEFAULT '[]'::jsonb,
  private_contacts_visible_to text NOT NULL DEFAULT 'owner',
  branch_contacts_visible_to text NOT NULL DEFAULT 'branch',
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_settings_default_party_roles_check CHECK (
    cardinality(default_party_roles) BETWEEN 1 AND 8
    AND default_party_roles <@ ARRAY[
      'supplier', 'client', 'contractor', 'vendor', 'partner', 'receiver', 'payer', 'other'
    ]
  ),
  CONSTRAINT crm_settings_default_contact_visibility_check CHECK (
    default_contact_visibility IN ('private', 'branch', 'organization')
  ),
  CONSTRAINT crm_settings_tags_check CHECK (cardinality(tags) <= 100),
  CONSTRAINT crm_settings_contact_roles_check CHECK (public.crm_valid_contact_roles(contact_roles)),
  CONSTRAINT crm_settings_private_visible_check CHECK (
    private_contacts_visible_to IN ('owner', 'managers')
  ),
  CONSTRAINT crm_settings_branch_visible_check CHECK (
    branch_contacts_visible_to IN ('branch', 'organization')
  )
);

COMMENT ON TABLE public.crm_settings IS
  'CRM settings of an organization; a missing row means the defaults.';

ALTER TABLE public.crm_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS crm_settings_select ON public.crm_settings;
CREATE POLICY crm_settings_select ON public.crm_settings
  FOR SELECT TO authenticated
  USING (public.is_org_member(organization_id));

DROP POLICY IF EXISTS crm_settings_insert ON public.crm_settings;
CREATE POLICY crm_settings_insert ON public.crm_settings
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'crm.settings.manage')
  );

DROP POLICY IF EXISTS crm_settings_update ON public.crm_settings;
CREATE POLICY crm_settings_update ON public.crm_settings
  FOR UPDATE TO authenticated
  USING (
    public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'crm.settings.manage')
  )
  WITH CHECK (
    public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'crm.settings.manage')
  );

REVOKE ALL ON public.crm_settings FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.crm_settings TO authenticated;

-- Kto i kiedy zmienił ustawienia CRM, zostaje w dzienniku zmian.
DO $$
BEGIN
  PERFORM audit.enable_tracking('public.crm_settings'::regclass);
END
$$;

-- Ustawienie widoczności kontaktów bez RLS ustawień (używane w polityce
-- crm_contacts). 'private' -> owner | managers, 'branch' -> branch | organization.
CREATE OR REPLACE FUNCTION public.crm_contact_visibility_setting(p_org uuid, p_scope text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT CASE p_scope
    WHEN 'private' THEN coalesce(
      (SELECT s.private_contacts_visible_to FROM public.crm_settings s WHERE s.organization_id = p_org),
      'owner'
    )
    WHEN 'branch' THEN coalesce(
      (SELECT s.branch_contacts_visible_to FROM public.crm_settings s WHERE s.organization_id = p_org),
      'branch'
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.crm_contact_visibility_setting(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_contact_visibility_setting(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Własne role osób przy kontrahencie
-- ---------------------------------------------------------------------------

ALTER TABLE public.crm_party_contacts
  DROP CONSTRAINT IF EXISTS crm_party_contacts_relationship_type_check;
ALTER TABLE public.crm_party_contacts
  ADD CONSTRAINT crm_party_contacts_relationship_type_check CHECK (
    relationship_type IN (
      'primary', 'billing', 'sales', 'technical', 'owner', 'representative', 'other'
    )
    OR relationship_type ~ '^x_[a-z0-9_]{1,40}$'
  );

-- Nowa własna rola musi być w ustawieniach. Rola już użyta w organizacji
-- przechodzi (scalanie kontrahentów kopiuje powiązania także po usunięciu
-- roli z ustawień).
CREATE OR REPLACE FUNCTION public.crm_party_contacts_check_custom_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  IF NEW.relationship_type LIKE 'x\_%'
     AND (TG_OP = 'INSERT' OR NEW.relationship_type IS DISTINCT FROM OLD.relationship_type)
     AND NOT EXISTS (
       SELECT 1
       FROM public.crm_settings s, jsonb_array_elements(s.contact_roles) AS e
       WHERE s.organization_id = NEW.organization_id
         AND e ->> 'key' = NEW.relationship_type
     )
     AND NOT EXISTS (
       SELECT 1
       FROM public.crm_party_contacts l
       WHERE l.organization_id = NEW.organization_id
         AND l.relationship_type = NEW.relationship_type
         AND l.id <> NEW.id
     )
  THEN
    RAISE EXCEPTION 'crm_unknown_contact_role' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_party_contacts_check_custom_role() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS crm_party_contacts_custom_role ON public.crm_party_contacts;
CREATE TRIGGER crm_party_contacts_custom_role
  BEFORE INSERT OR UPDATE OF relationship_type ON public.crm_party_contacts
  FOR EACH ROW EXECUTE FUNCTION public.crm_party_contacts_check_custom_role();

-- ---------------------------------------------------------------------------
-- 4. Kto widzi kontakty prywatne i oddziałowe
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS crm_contacts_select ON public.crm_contacts;
CREATE POLICY crm_contacts_select ON public.crm_contacts
  FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'crm.contacts.read')
    AND (
      visibility_scope = 'organization'
      OR (
        visibility_scope = 'private'
        AND (
          owner_user_id = (SELECT auth.uid())
          OR (
            public.crm_contact_visibility_setting(organization_id, 'private') = 'managers'
            AND public.has_permission(organization_id, 'crm.settings.manage')
          )
        )
      )
      OR (
        visibility_scope = 'branch'
        AND branch_id IS NOT NULL
        AND (
          public.has_branch_permission(organization_id, branch_id, 'crm.contacts.read')
          OR public.crm_contact_visibility_setting(organization_id, 'branch') = 'organization'
        )
      )
    )
  );

-- Szukanie duplikatów osób po e-mailu przy imporcie.
CREATE INDEX IF NOT EXISTS crm_contacts_org_email_lower_idx
  ON public.crm_contacts (organization_id, lower(btrim(email)))
  WHERE deleted_at IS NULL AND email IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 5. Import CSV
-- ---------------------------------------------------------------------------

-- Wiersze: [{ "row": 2, "party": {...}, "roles": ["supplier"], "address": {...} | null }].
-- p_on_duplicate: 'skip' (ten sam NIP: pomiń) albo 'update' (uzupełnij
-- niepuste pola z pliku, dopisz role i tagi). Zwraca wynik każdego wiersza.
CREATE OR REPLACE FUNCTION public.crm_import_parties(
  p_org uuid,
  p_rows jsonb,
  p_on_duplicate text DEFAULT 'skip'
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_item jsonb;
  v_party jsonb;
  v_row integer;
  v_tax text;
  v_existing uuid;
  v_id uuid;
  v_roles text[];
  v_results jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_org_member(p_org)
     OR NOT public.has_permission(p_org, 'crm.parties.create') THEN
    RAISE EXCEPTION 'crm_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_on_duplicate NOT IN ('skip', 'update') THEN
    RAISE EXCEPTION 'crm_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_on_duplicate = 'update' AND NOT public.has_permission(p_org, 'crm.parties.update') THEN
    RAISE EXCEPTION 'crm_forbidden' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 2000 THEN
    RAISE EXCEPTION 'crm_import_too_large' USING ERRCODE = 'P0001';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_row := nullif(v_item ->> 'row', '')::integer;
    v_party := coalesce(v_item -> 'party', '{}'::jsonb);
    v_roles := ARRAY(SELECT jsonb_array_elements_text(coalesce(v_item -> 'roles', '[]'::jsonb)));
    v_tax := public.crm_normalize_tax_id(v_party ->> 'tax_id');
    v_existing := NULL;

    IF v_tax IS NOT NULL THEN
      SELECT coalesce(p.merged_into_party_id, p.id) INTO v_existing
      FROM public.crm_parties p
      WHERE p.organization_id = p_org
        AND p.tax_id_normalized = v_tax
        AND p.deleted_at IS NULL
      ORDER BY (p.merged_into_party_id IS NULL) DESC, p.counterparty_number
      LIMIT 1;
    END IF;

    BEGIN
      IF v_existing IS NOT NULL AND p_on_duplicate = 'skip' THEN
        v_results := v_results || jsonb_build_object(
          'row', v_row, 'status', 'skipped', 'party_id', v_existing
        );
      ELSIF v_existing IS NOT NULL THEN
        UPDATE public.crm_parties p
        SET legal_name = coalesce(nullif(v_party ->> 'legal_name', ''), p.legal_name),
            vat_id = coalesce(nullif(v_party ->> 'vat_id', ''), p.vat_id),
            regon = coalesce(nullif(v_party ->> 'regon', ''), p.regon),
            krs = coalesce(nullif(v_party ->> 'krs', ''), p.krs),
            email = coalesce(nullif(v_party ->> 'email', ''), p.email),
            phone = coalesce(nullif(v_party ->> 'phone', ''), p.phone),
            website = coalesce(nullif(v_party ->> 'website', ''), p.website),
            notes = coalesce(nullif(v_party ->> 'notes', ''), p.notes),
            default_payment_days = coalesce(
              nullif(v_party ->> 'default_payment_days', '')::integer, p.default_payment_days
            ),
            default_currency = coalesce(
              nullif(upper(v_party ->> 'default_currency'), ''), p.default_currency
            ),
            tags = ARRAY(
              SELECT DISTINCT t FROM unnest(
                p.tags || ARRAY(SELECT jsonb_array_elements_text(coalesce(v_party -> 'tags', '[]'::jsonb)))
              ) AS t
            ),
            updated_by = auth.uid(),
            updated_at = now()
        WHERE p.id = v_existing AND p.organization_id = p_org;

        INSERT INTO public.crm_party_roles (organization_id, party_id, role)
        SELECT DISTINCT p_org, v_existing, r FROM unnest(v_roles) AS r
        ON CONFLICT (party_id, role) DO NOTHING;

        v_results := v_results || jsonb_build_object(
          'row', v_row, 'status', 'updated', 'party_id', v_existing
        );
      ELSE
        v_id := public.crm_create_party(
          p_org,
          v_party,
          v_roles,
          CASE
            WHEN jsonb_typeof(v_item -> 'address') = 'object'
              THEN jsonb_build_array((v_item -> 'address') || '{"is_default": true}'::jsonb)
            ELSE '[]'::jsonb
          END,
          '[]'::jsonb,
          '[]'::jsonb
        );
        v_results := v_results || jsonb_build_object(
          'row', v_row, 'status', 'created', 'party_id', v_id
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_results := v_results || jsonb_build_object(
        'row', v_row, 'status', 'error', 'error', SQLERRM
      );
    END;
  END LOOP;

  RETURN v_results;
END;
$$;

-- Wiersze: [{ "row": 2, "contact": {...}, "party_tax_id": "…" | null,
-- "party_number": 12 | null, "relationship_type": "primary" }].
-- Ta sama osoba to ten sam e-mail. Prywatna osoba należy do importującego.
CREATE OR REPLACE FUNCTION public.crm_import_contacts(
  p_org uuid,
  p_rows jsonb,
  p_on_duplicate text DEFAULT 'skip'
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_item jsonb;
  v_contact jsonb;
  v_row integer;
  v_email text;
  v_scope text;
  v_existing uuid;
  v_id uuid;
  v_status text;
  v_party uuid;
  v_party_tax text;
  v_party_number integer;
  v_warning text;
  v_results jsonb := '[]'::jsonb;
BEGIN
  IF v_user IS NULL OR NOT public.is_org_member(p_org)
     OR NOT public.has_permission(p_org, 'crm.contacts.create') THEN
    RAISE EXCEPTION 'crm_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_on_duplicate NOT IN ('skip', 'update') THEN
    RAISE EXCEPTION 'crm_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 2000 THEN
    RAISE EXCEPTION 'crm_import_too_large' USING ERRCODE = 'P0001';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_row := nullif(v_item ->> 'row', '')::integer;
    v_contact := coalesce(v_item -> 'contact', '{}'::jsonb);
    v_email := nullif(lower(btrim(coalesce(v_contact ->> 'email', ''))), '');
    v_scope := coalesce(nullif(v_contact ->> 'visibility_scope', ''), 'organization');
    v_existing := NULL;
    v_warning := NULL;

    IF v_email IS NOT NULL THEN
      SELECT c.id INTO v_existing
      FROM public.crm_contacts c
      WHERE c.organization_id = p_org
        AND c.deleted_at IS NULL
        AND c.email IS NOT NULL
        AND lower(btrim(c.email)) = v_email
      ORDER BY c.created_at
      LIMIT 1;
    END IF;

    BEGIN
      IF v_existing IS NOT NULL AND p_on_duplicate = 'skip' THEN
        v_id := v_existing;
        v_status := 'skipped';
      ELSIF v_existing IS NOT NULL THEN
        UPDATE public.crm_contacts c
        SET first_name = coalesce(nullif(v_contact ->> 'first_name', ''), c.first_name),
            last_name = coalesce(nullif(v_contact ->> 'last_name', ''), c.last_name),
            phone = coalesce(nullif(v_contact ->> 'phone', ''), c.phone),
            mobile = coalesce(nullif(v_contact ->> 'mobile', ''), c.mobile),
            job_title = coalesce(nullif(v_contact ->> 'job_title', ''), c.job_title),
            notes = coalesce(nullif(v_contact ->> 'notes', ''), c.notes),
            updated_by = v_user,
            updated_at = now()
        WHERE c.id = v_existing AND c.organization_id = p_org;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'crm_forbidden' USING ERRCODE = '42501';
        END IF;
        v_id := v_existing;
        v_status := 'updated';
      ELSE
        INSERT INTO public.crm_contacts (
          organization_id, visibility_scope, owner_user_id, branch_id,
          first_name, last_name, display_name, email, phone, mobile, job_title, notes,
          created_by, updated_by
        )
        VALUES (
          p_org,
          v_scope,
          CASE WHEN v_scope = 'private' THEN v_user END,
          CASE WHEN v_scope = 'branch' THEN nullif(v_contact ->> 'branch_id', '')::uuid END,
          nullif(v_contact ->> 'first_name', ''),
          nullif(v_contact ->> 'last_name', ''),
          v_contact ->> 'display_name',
          nullif(btrim(coalesce(v_contact ->> 'email', '')), ''),
          nullif(v_contact ->> 'phone', ''),
          nullif(v_contact ->> 'mobile', ''),
          nullif(v_contact ->> 'job_title', ''),
          nullif(v_contact ->> 'notes', ''),
          v_user, v_user
        )
        RETURNING id INTO v_id;
        v_status := 'created';
      END IF;

      -- Kontrahent po NIP albo numerze; brak kontrahenta nie zatrzymuje osoby.
      v_party := NULL;
      v_party_tax := public.crm_normalize_tax_id(v_item ->> 'party_tax_id');
      v_party_number := nullif(v_item ->> 'party_number', '')::integer;
      IF v_party_tax IS NOT NULL OR v_party_number IS NOT NULL THEN
        SELECT coalesce(p.merged_into_party_id, p.id) INTO v_party
        FROM public.crm_parties p
        WHERE p.organization_id = p_org
          AND p.deleted_at IS NULL
          AND (
            (v_party_tax IS NOT NULL AND p.tax_id_normalized = v_party_tax)
            OR (v_party_tax IS NULL AND p.counterparty_number = v_party_number)
          )
        ORDER BY (p.merged_into_party_id IS NULL) DESC, p.counterparty_number
        LIMIT 1;

        IF v_party IS NULL THEN
          v_warning := 'party_not_found';
        ELSE
          BEGIN
            PERFORM public.crm_link_party_contact(
              p_org, v_party, v_id,
              coalesce(nullif(v_item ->> 'relationship_type', ''), 'primary'),
              false,
              NULL
            );
          EXCEPTION WHEN OTHERS THEN
            v_warning := 'link_failed';
          END;
        END IF;
      END IF;

      v_results := v_results || jsonb_strip_nulls(jsonb_build_object(
        'row', v_row, 'status', v_status, 'contact_id', v_id,
        'party_id', v_party, 'warning', v_warning
      ));
    EXCEPTION WHEN OTHERS THEN
      v_results := v_results || jsonb_build_object(
        'row', v_row, 'status', 'error', 'error', SQLERRM
      );
    END;
  END LOOP;

  RETURN v_results;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Pulpit CRM
-- ---------------------------------------------------------------------------

-- Liczby i krótkie listy w jednym wywołaniu. Uprawnienia odczytu działają
-- przez RLS (funkcja jest wywoływana z prawami użytkownika).
CREATE OR REPLACE FUNCTION public.crm_dashboard(p_org uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $$
DECLARE
  v_since timestamptz := now() - interval '30 days';
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_org_member(p_org) THEN
    RAISE EXCEPTION 'crm_forbidden' USING ERRCODE = '42501';
  END IF;

  WITH parties AS (
    SELECT p.*
    FROM public.crm_parties p
    WHERE p.organization_id = p_org
      AND p.deleted_at IS NULL
      AND p.merged_into_party_id IS NULL
  ),
  roles AS (
    SELECT r.party_id, r.role
    FROM public.crm_party_roles r
    JOIN parties p ON p.id = r.party_id
  ),
  suppliers_no_tax AS (
    SELECT p.id, p.display_name, p.counterparty_number
    FROM parties p
    WHERE p.status <> 'archived'
      AND p.party_kind = 'organization'
      AND p.tax_id_normalized IS NULL
      AND EXISTS (SELECT 1 FROM roles r WHERE r.party_id = p.id AND r.role = 'supplier')
  ),
  vat_issues AS (
    SELECT p.id, p.display_name, p.counterparty_number, p.vat_status, p.vat_status_checked_at
    FROM parties p
    WHERE p.status <> 'archived'
      AND p.vat_status IN ('not_registered', 'invalid')
  ),
  deliveries AS (
    SELECT h.id, h.document_number, h.posted_at, h.branch_id,
           h.counterparty_id, coalesce(p.display_name, h.counterparty_name) AS party_name
    FROM public.inventory_movement_headers h
    LEFT JOIN parties p ON p.id = h.counterparty_id
    WHERE h.organization_id = p_org
      AND h.movement_type_code = '101'
      AND h.status = 'posted'
      AND h.deleted_at IS NULL
      AND h.counterparty_id IS NOT NULL
    ORDER BY h.posted_at DESC NULLS LAST
    LIMIT 5
  )
  SELECT jsonb_build_object(
    'parties', (SELECT count(*) FROM parties WHERE status <> 'archived'),
    'archived_parties', (SELECT count(*) FROM parties WHERE status = 'archived'),
    'suppliers', (
      SELECT count(DISTINCT r.party_id) FROM roles r
      JOIN parties p ON p.id = r.party_id
      WHERE r.role = 'supplier' AND p.status <> 'archived'
    ),
    'clients', (
      SELECT count(DISTINCT r.party_id) FROM roles r
      JOIN parties p ON p.id = r.party_id
      WHERE r.role = 'client' AND p.status <> 'archived'
    ),
    'contacts', (
      SELECT count(*) FROM public.crm_contacts c
      WHERE c.organization_id = p_org AND c.deleted_at IS NULL
    ),
    'new_parties_30d', (SELECT count(*) FROM parties WHERE created_at >= v_since),
    'recent_parties', coalesce((
      SELECT jsonb_agg(x ORDER BY x.created_at DESC)
      FROM (
        SELECT p.id, p.display_name, p.counterparty_number, p.created_at
        FROM parties p
        WHERE p.status <> 'archived'
        ORDER BY p.created_at DESC
        LIMIT 5
      ) x
    ), '[]'::jsonb),
    'suppliers_without_tax_id', (SELECT count(*) FROM suppliers_no_tax),
    'suppliers_without_tax_id_list', coalesce((
      SELECT jsonb_agg(x ORDER BY x.display_name)
      FROM (SELECT * FROM suppliers_no_tax ORDER BY display_name LIMIT 5) x
    ), '[]'::jsonb),
    'vat_issues', (SELECT count(*) FROM vat_issues),
    'vat_issues_list', coalesce((
      SELECT jsonb_agg(x ORDER BY x.display_name)
      FROM (SELECT * FROM vat_issues ORDER BY display_name LIMIT 5) x
    ), '[]'::jsonb),
    'recent_deliveries', coalesce((
      SELECT jsonb_agg(d ORDER BY d.posted_at DESC NULLS LAST) FROM deliveries d
    ), '[]'::jsonb)
  )
  INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_import_parties(uuid, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_import_contacts(uuid, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_dashboard(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_valid_contact_roles(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.crm_import_parties(uuid, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_import_contacts(uuid, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_dashboard(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_valid_contact_roles(jsonb) TO authenticated;
