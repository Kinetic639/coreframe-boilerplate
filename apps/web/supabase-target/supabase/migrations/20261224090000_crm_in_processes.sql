-- =============================================================================
-- CRM, etap 3: kontrahent w procesach.
--
--   1. Nowe, wąskie uprawnienie crm.parties.quick_create: dodanie kontrahenta
--      z dokumentu magazynowego (bez edycji i archiwizacji). Dostają je role,
--      które tworzą ruchy magazynowe (warehouse.inventory.operate, także przez
--      warehouse.* i warehouse.inventory.*), również w zakresie oddziału.
--   2. crm_quick_create_party: nowy kontrahent albo istniejący z tym samym
--      NIP. Rejestry (Biała lista, VIES) są dostępne także z tym uprawnieniem.
--   3. Dokumenty magazynowe: counterparty_id jako uuid z kluczem obcym do
--      crm_parties. Stare dokumenty dopięte po id z danych nadawcy, NIP albo
--      dokładnej nazwie. Zaksięgowany dokument może jeszcze przez 15 minut
--      dostać brakujące dane stron i klucz trasy od osoby, która go
--      zaksięgowała (wcześniej te zapisy odbijała blokada zaksięgowanych
--      dokumentów i PZ tracił kontrahenta).
--   4. Zlecenia napraw i zamówienia wewnętrzne: opcjonalny client_party_id.
--      Podpina się sam po dokładnej nazwie (także bez numeru klienta
--      w nawiasie, np. „VW (156656)”), tekst klienta zostaje.
--   5. Stary rejestr dostawców (inventory_suppliers) przechodzi do CRM:
--      wpisy stają się kontrahentami z rolą dostawcy, klucze obce zamówień
--      zakupu, produktów, wariantów i reguł zamawiania wskazują crm_parties,
--      a stara tabela znika.
--   6. Karta i użycie kontrahenta: zlecenia i zamówienia wewnętrzne.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Uprawnienie crm.parties.quick_create
-- ---------------------------------------------------------------------------

INSERT INTO public.permissions (slug, name, category, action, description)
VALUES (
  'crm.parties.quick_create',
  'CRM Parties Quick Create',
  'crm',
  'parties.quick_create',
  'Add a counterparty from a warehouse document (create only)'
)
ON CONFLICT (slug) DO NOTHING;

-- Każda rola, która tworzy ruchy magazynowe, dostaje szybkie dodanie. Rola
-- z crm.* albo crm.parties.* już je ma przez wzorzec; osobny wpis dałby
-- kompilatorowi uprawnień ten sam slug dwa razy i przerwał przeliczenie.
INSERT INTO public.role_permissions (role_id, permission_id, allowed)
SELECT DISTINCT rp.role_id, qp.id, true
FROM public.role_permissions rp
JOIN public.permissions p ON p.id = rp.permission_id
JOIN public.roles r ON r.id = rp.role_id AND r.deleted_at IS NULL
CROSS JOIN (
  SELECT id FROM public.permissions WHERE slug = 'crm.parties.quick_create'
) qp
WHERE rp.deleted_at IS NULL
  AND rp.allowed
  AND p.slug IN ('warehouse.*', 'warehouse.inventory.*', 'warehouse.inventory.operate')
  AND NOT EXISTS (
    SELECT 1
    FROM public.role_permissions w
    JOIN public.permissions wp ON wp.id = w.permission_id
    WHERE w.role_id = rp.role_id
      AND w.deleted_at IS NULL
      AND wp.slug IN ('crm.*', 'crm.parties.*')
  )
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Nowy slug: posiadacze crm.* i ról magazynowych potrzebują przeliczenia.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT user_id, organization_id
    FROM public.user_effective_permissions
    WHERE permission_slug = 'crm.*'
       OR permission_slug_exact = 'warehouse.inventory.operate'
  LOOP
    PERFORM public.compile_user_permissions(r.user_id, r.organization_id);
  END LOOP;
END $$;

-- Może dodać kontrahenta: pełne crm.parties.create w organizacji albo
-- szybkie dodanie w organizacji lub dowolnym oddziale.
CREATE OR REPLACE FUNCTION public.crm_can_quick_create_party(p_org uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT auth.uid() IS NOT NULL
    AND public.is_org_member(p_org)
    AND (
      public.has_permission(p_org, 'crm.parties.create')
      OR EXISTS (
        SELECT 1
        FROM public.user_effective_permissions e
        WHERE e.user_id = auth.uid()
          AND e.organization_id = p_org
          AND e.permission_slug_exact = 'crm.parties.quick_create'
      )
    );
$$;

-- ---------------------------------------------------------------------------
-- 2. Rejestry także dla szybkiego dodania
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS crm_registry_cache_select ON public.crm_registry_cache;
CREATE POLICY crm_registry_cache_select ON public.crm_registry_cache
  FOR SELECT TO authenticated
  USING (
    public.crm_can_quick_create_party(organization_id)
    OR (
      public.is_org_member(organization_id)
      AND public.has_permission(organization_id, 'crm.parties.update')
    )
  );

DROP POLICY IF EXISTS crm_registry_cache_insert ON public.crm_registry_cache;
CREATE POLICY crm_registry_cache_insert ON public.crm_registry_cache
  FOR INSERT TO authenticated
  WITH CHECK (
    public.crm_can_quick_create_party(organization_id)
    OR (
      public.is_org_member(organization_id)
      AND public.has_permission(organization_id, 'crm.parties.update')
    )
  );

DROP POLICY IF EXISTS crm_registry_cache_update ON public.crm_registry_cache;
CREATE POLICY crm_registry_cache_update ON public.crm_registry_cache
  FOR UPDATE TO authenticated
  USING (
    public.crm_can_quick_create_party(organization_id)
    OR (
      public.is_org_member(organization_id)
      AND public.has_permission(organization_id, 'crm.parties.update')
    )
  )
  WITH CHECK (
    public.crm_can_quick_create_party(organization_id)
    OR (
      public.is_org_member(organization_id)
      AND public.has_permission(organization_id, 'crm.parties.update')
    )
  );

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
       public.crm_can_quick_create_party(p_org)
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

  DELETE FROM public.crm_registry_quota WHERE day < v_day - 7;

  RETURN v_used IS NOT NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2b. Szybkie dodanie kontrahenta
-- ---------------------------------------------------------------------------
-- Ten sam NIP już jest → zwraca istniejącego (scalonego: jego docelowego),
-- bez zmian w danych. Kontrahent z archiwum: błąd crm_party_archived.
-- Wynik: {"party_id": uuid, "created": boolean}.

CREATE OR REPLACE FUNCTION public.crm_quick_create_party(
  p_org uuid,
  p_party jsonb,
  p_address jsonb DEFAULT NULL,
  p_role text DEFAULT 'supplier'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_id uuid;
  v_status text;
  v_name text := nullif(btrim(p_party ->> 'display_name'), '');
  v_tax_id text := nullif(btrim(p_party ->> 'tax_id'), '');
  v_tax_norm text;
  v_country text := coalesce(nullif(upper(btrim(p_party ->> 'country_code')), ''), 'PL');
  v_kind text := coalesce(nullif(p_party ->> 'party_kind', ''), 'organization');
  v_number integer;
BEGIN
  IF NOT public.crm_can_quick_create_party(p_org) THEN
    RAISE EXCEPTION 'crm_forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_name IS NULL OR char_length(v_name) > 300
     OR coalesce(p_role, '') NOT IN ('supplier', 'client')
     OR v_kind NOT IN ('organization', 'individual')
     OR v_country !~ '^[A-Z]{2}$'
     OR char_length(coalesce(v_tax_id, '')) > 32 THEN
    RAISE EXCEPTION 'crm_invalid' USING ERRCODE = '22023';
  END IF;

  v_tax_norm := public.crm_normalize_tax_id(v_tax_id);

  IF v_tax_norm IS NOT NULL THEN
    SELECT coalesce(t.id, p.id), coalesce(t.status, p.status)
    INTO v_id, v_status
    FROM public.crm_parties p
    LEFT JOIN public.crm_parties t
      ON t.id = p.merged_into_party_id AND t.organization_id = p.organization_id
         AND t.deleted_at IS NULL
    WHERE p.organization_id = p_org
      AND p.deleted_at IS NULL
      AND p.tax_id_normalized = v_tax_norm
    ORDER BY (p.merged_into_party_id IS NULL) DESC,
             (p.status = 'active') DESC,
             p.counterparty_number
    LIMIT 1;

    IF v_id IS NOT NULL THEN
      IF v_status = 'archived' THEN
        RAISE EXCEPTION 'crm_party_archived' USING ERRCODE = 'P0001';
      END IF;
      RETURN jsonb_build_object('party_id', v_id, 'created', false);
    END IF;
  END IF;

  v_id := gen_random_uuid();
  v_number := public.reserve_organization_entity_number(p_org, 'crm_party', v_id);

  INSERT INTO public.crm_parties (
    id, organization_id, counterparty_number, party_kind, display_name, legal_name,
    tax_id, vat_id, regon, krs, email, phone, status, country_code,
    vat_status, vat_status_checked_at, created_by, updated_by
  )
  VALUES (
    v_id, p_org, v_number, v_kind,
    v_name,
    nullif(btrim(p_party ->> 'legal_name'), ''),
    v_tax_id,
    nullif(btrim(p_party ->> 'vat_id'), ''),
    nullif(btrim(p_party ->> 'regon'), ''),
    nullif(btrim(p_party ->> 'krs'), ''),
    nullif(btrim(p_party ->> 'email'), ''),
    nullif(btrim(p_party ->> 'phone'), ''),
    'active',
    v_country,
    nullif(p_party ->> 'vat_status', ''),
    CASE WHEN nullif(p_party ->> 'vat_status', '') IS NOT NULL THEN now() END,
    v_user, v_user
  );

  INSERT INTO public.crm_party_roles (organization_id, party_id, role)
  VALUES (p_org, v_id, p_role);

  IF p_address IS NOT NULL AND (
    nullif(btrim(p_address ->> 'street'), '') IS NOT NULL
    OR nullif(btrim(p_address ->> 'city'), '') IS NOT NULL
    OR nullif(btrim(p_address ->> 'postal_code'), '') IS NOT NULL
  ) THEN
    INSERT INTO public.crm_party_addresses (
      organization_id, party_id, address_type, is_default, country, city,
      postal_code, street, building_number, unit_number
    )
    VALUES (
      p_org, v_id, 'registered', true,
      coalesce(nullif(btrim(p_address ->> 'country'), ''), v_country),
      nullif(btrim(p_address ->> 'city'), ''),
      nullif(btrim(p_address ->> 'postal_code'), ''),
      nullif(btrim(p_address ->> 'street'), ''),
      nullif(btrim(p_address ->> 'building_number'), ''),
      nullif(btrim(p_address ->> 'unit_number'), '')
    );
  END IF;

  RETURN jsonb_build_object('party_id', v_id, 'created', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Dokumenty magazynowe: kontrahent jako klucz obcy
-- ---------------------------------------------------------------------------

-- Zaksięgowany dokument jest nienaruszalny, poza storno i jednym wyjątkiem:
-- osoba, która go zaksięgowała, może w ciągu 15 minut uzupełnić puste dane
-- stron, kontrahenta i klucz trasy (aplikacja zapisuje je zaraz po
-- księgowaniu). Wypełnione wartości już się nie zmieniają.
CREATE OR REPLACE FUNCTION public.inventory_prevent_header_modification()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_fill_cols text[] := ARRAY[
    'route_key', 'sender_name', 'sender_details', 'recipient_name',
    'recipient_details', 'counterparty_details', 'counterparty_id', 'updated_at'
  ];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('posted', 'cancelled', 'reversed') THEN
      RAISE EXCEPTION 'Cannot delete a finalized movement (status=%)', OLD.status;
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status IN ('posted', 'cancelled', 'reversed') THEN
    -- Uzupełnienie pustych danych zaraz po zaksięgowaniu.
    IF OLD.status = 'posted'
       AND NEW.status = 'posted'
       AND OLD.posted_by IS NOT NULL
       AND OLD.posted_by = auth.uid()
       AND OLD.posted_at > now() - interval '15 minutes'
       AND (to_jsonb(NEW) - v_fill_cols) = (to_jsonb(OLD) - v_fill_cols)
       AND (OLD.route_key IS NULL OR NEW.route_key IS NOT DISTINCT FROM OLD.route_key)
       AND (OLD.sender_name IS NULL OR NEW.sender_name IS NOT DISTINCT FROM OLD.sender_name)
       AND (OLD.sender_details IS NULL OR NEW.sender_details IS NOT DISTINCT FROM OLD.sender_details)
       AND (OLD.recipient_name IS NULL OR NEW.recipient_name IS NOT DISTINCT FROM OLD.recipient_name)
       AND (OLD.recipient_details IS NULL OR NEW.recipient_details IS NOT DISTINCT FROM OLD.recipient_details)
       AND (OLD.counterparty_details IS NULL OR NEW.counterparty_details IS NOT DISTINCT FROM OLD.counterparty_details)
       AND (OLD.counterparty_id IS NULL OR NEW.counterparty_id IS NOT DISTINCT FROM OLD.counterparty_id)
    THEN
      RETURN NEW;
    END IF;

    IF NOT (
      OLD.status = 'posted'
      AND NEW.status = 'reversed'
      AND OLD.reversal_movement_id IS NULL
      AND NEW.reversal_movement_id IS NOT NULL
      AND NEW.reversed_by IS NOT NULL
      AND NEW.reversed_at IS NOT NULL
      AND (to_jsonb(NEW) - ARRAY['status', 'reversal_movement_id', 'reversed_by', 'reversed_at', 'updated_at'])
          = (to_jsonb(OLD) - ARRAY['status', 'reversal_movement_id', 'reversed_by', 'reversed_at', 'updated_at'])
      AND EXISTS (
        SELECT 1 FROM public.inventory_movement_headers r
        WHERE r.id = NEW.reversal_movement_id
          AND r.original_movement_id = OLD.id
          AND r.movement_type_code = '900'
      )
    ) THEN
      RAISE EXCEPTION 'Cannot modify a finalized movement (status=%) -- only the reversal lifecycle transition is permitted', OLD.status
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- Dopinanie starych dokumentów omija blokadę zaksięgowanych (tylko tutaj).
ALTER TABLE public.inventory_movement_headers
  DISABLE TRIGGER inventory_movement_headers_immutable_v2;

DO $$
BEGIN
  IF (
    SELECT data_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'inventory_movement_headers'
      AND column_name = 'counterparty_id'
  ) = 'text' THEN
    ALTER TABLE public.inventory_movement_headers
      ALTER COLUMN counterparty_id TYPE uuid
      USING (
        CASE
          WHEN counterparty_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN counterparty_id::uuid
        END
      );
  END IF;
END $$;

-- Id spoza organizacji albo nieistniejące: bez kontrahenta.
UPDATE public.inventory_movement_headers h
SET counterparty_id = NULL
WHERE h.counterparty_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.crm_parties p
    WHERE p.id = h.counterparty_id AND p.organization_id = h.organization_id
  );

-- a) kontrahent wybrany z CRM w danych nadawcy lub odbiorcy
UPDATE public.inventory_movement_headers h
SET counterparty_id = p.id
FROM public.crm_parties p
WHERE h.counterparty_id IS NULL
  AND p.organization_id = h.organization_id
  AND p.id::text = coalesce(
    h.sender_details ->> 'crmPartyId',
    h.counterparty_details ->> 'crmPartyId',
    h.recipient_details ->> 'crmPartyId'
  );

-- b) NIP z danych dokumentu, gdy pasuje dokładnie jeden kontrahent
UPDATE public.inventory_movement_headers h
SET counterparty_id = m.party_id
FROM (
  SELECT h2.id AS header_id, min(p.id::text)::uuid AS party_id
  FROM public.inventory_movement_headers h2
  JOIN public.crm_parties p
    ON p.organization_id = h2.organization_id
   AND p.deleted_at IS NULL
   AND p.merged_into_party_id IS NULL
   AND p.tax_id_normalized = public.crm_normalize_tax_id(coalesce(
         h2.sender_details ->> 'nip',
         h2.counterparty_details ->> 'nip'
       ))
  WHERE h2.counterparty_id IS NULL
  GROUP BY h2.id
  HAVING count(*) = 1
) m
WHERE h.id = m.header_id;

-- c) dokładna nazwa (bez wielkości liter), gdy pasuje dokładnie jeden
UPDATE public.inventory_movement_headers h
SET counterparty_id = m.party_id
FROM (
  SELECT h2.id AS header_id, min(p.id::text)::uuid AS party_id
  FROM public.inventory_movement_headers h2
  JOIN public.crm_parties p
    ON p.organization_id = h2.organization_id
   AND p.deleted_at IS NULL
   AND p.merged_into_party_id IS NULL
   AND lower(btrim(h2.counterparty_name)) IN (
         lower(btrim(p.display_name)), lower(btrim(coalesce(p.legal_name, '')))
       )
  WHERE h2.counterparty_id IS NULL
    AND nullif(btrim(h2.counterparty_name), '') IS NOT NULL
    AND h2.movement_type_code IN ('101', '102')
  GROUP BY h2.id
  HAVING count(*) = 1
) m
WHERE h.id = m.header_id;

ALTER TABLE public.inventory_movement_headers
  ENABLE TRIGGER inventory_movement_headers_immutable_v2;

ALTER TABLE public.inventory_movement_headers
  DROP CONSTRAINT IF EXISTS inventory_movement_headers_counterparty_fkey;
ALTER TABLE public.inventory_movement_headers
  ADD CONSTRAINT inventory_movement_headers_counterparty_fkey
  FOREIGN KEY (organization_id, counterparty_id)
  REFERENCES public.crm_parties (organization_id, id)
  ON DELETE SET NULL (counterparty_id);

-- ---------------------------------------------------------------------------
-- 4. Klient z CRM w zleceniach napraw i zamówieniach wewnętrznych
-- ---------------------------------------------------------------------------

ALTER TABLE public.repair_orders
  ADD COLUMN IF NOT EXISTS client_party_id uuid;
ALTER TABLE public.internal_orders
  ADD COLUMN IF NOT EXISTS client_party_id uuid;

ALTER TABLE public.repair_orders
  DROP CONSTRAINT IF EXISTS repair_orders_client_party_fkey;
ALTER TABLE public.repair_orders
  ADD CONSTRAINT repair_orders_client_party_fkey
  FOREIGN KEY (organization_id, client_party_id)
  REFERENCES public.crm_parties (organization_id, id)
  ON DELETE SET NULL (client_party_id);

ALTER TABLE public.internal_orders
  DROP CONSTRAINT IF EXISTS internal_orders_client_party_fkey;
ALTER TABLE public.internal_orders
  ADD CONSTRAINT internal_orders_client_party_fkey
  FOREIGN KEY (organization_id, client_party_id)
  REFERENCES public.crm_parties (organization_id, id)
  ON DELETE SET NULL (client_party_id);

CREATE INDEX IF NOT EXISTS repair_orders_client_party_idx
  ON public.repair_orders (organization_id, client_party_id, created_at DESC)
  WHERE client_party_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS internal_orders_client_party_idx
  ON public.internal_orders (organization_id, client_party_id, created_at DESC)
  WHERE client_party_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_parties_org_display_lower_idx
  ON public.crm_parties (organization_id, lower(btrim(display_name)))
  WHERE deleted_at IS NULL;

-- Jedyny aktywny kontrahent o tej nazwie (nazwa albo pełna nazwa, bez
-- wielkości liter). Numer klienta w nawiasie na końcu („VW (156656)”) nie
-- przeszkadza. Kilku pasujących albo żaden: NULL.
CREATE OR REPLACE FUNCTION public.crm_match_party_by_name(p_org uuid, p_name text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  WITH n AS (
    SELECT DISTINCT x AS name
    FROM unnest(ARRAY[
      lower(btrim(p_name)),
      lower(btrim(regexp_replace(p_name, '\s*\(\d+\)\s*$', '')))
    ]) AS x
    WHERE nullif(x, '') IS NOT NULL
  ),
  m AS (
    SELECT DISTINCT p.id
    FROM public.crm_parties p
    JOIN n ON n.name = lower(btrim(p.display_name))
           OR n.name = lower(btrim(coalesce(p.legal_name, '')))
    WHERE p.organization_id = p_org
      AND p.deleted_at IS NULL
      AND p.merged_into_party_id IS NULL
      AND p.status <> 'archived'
  )
  SELECT CASE WHEN count(*) = 1 THEN min(m.id::text)::uuid END FROM m;
$$;

-- Podpina klienta przy zapisie. Ręcznie wybrany kontrahent zostaje; zmiana
-- samego tekstu klienta podpina od nowa (albo odpina, gdy nic nie pasuje).
CREATE OR REPLACE FUNCTION public.crm_link_order_client()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_kind text;
  v_repair uuid;
BEGIN
  IF TG_TABLE_NAME = 'internal_orders' THEN
    v_kind := to_jsonb(NEW) ->> 'client_kind';
    v_repair := nullif(to_jsonb(NEW) ->> 'repair_order_id', '')::uuid;
    IF v_kind = 'branch' THEN
      IF TG_OP = 'INSERT' OR NEW.client_party_id IS NOT DISTINCT FROM OLD.client_party_id THEN
        NEW.client_party_id := NULL;
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.client_party_id IS DISTINCT FROM OLD.client_party_id
       OR NEW.client_name IS NOT DISTINCT FROM OLD.client_name THEN
      RETURN NEW;
    END IF;
    NEW.client_party_id := NULL;
  ELSIF NEW.client_party_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  -- Zamówienie do zlecenia: klient zlecenia.
  IF v_repair IS NOT NULL THEN
    SELECT r.client_party_id INTO NEW.client_party_id
    FROM public.repair_orders r
    WHERE r.id = v_repair AND r.organization_id = NEW.organization_id;
  END IF;

  IF NEW.client_party_id IS NULL AND nullif(btrim(NEW.client_name), '') IS NOT NULL THEN
    NEW.client_party_id := public.crm_match_party_by_name(NEW.organization_id, NEW.client_name);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS repair_orders_link_client ON public.repair_orders;
CREATE TRIGGER repair_orders_link_client
  BEFORE INSERT OR UPDATE OF client_name, client_party_id ON public.repair_orders
  FOR EACH ROW EXECUTE FUNCTION public.crm_link_order_client();

DROP TRIGGER IF EXISTS internal_orders_link_client ON public.internal_orders;
CREATE TRIGGER internal_orders_link_client
  BEFORE INSERT OR UPDATE OF client_name, client_party_id, client_kind ON public.internal_orders
  FOR EACH ROW EXECUTE FUNCTION public.crm_link_order_client();

-- Istniejące zlecenia i zamówienia (tylko te, które pasują).
UPDATE public.repair_orders r
SET client_party_id = m.party_id
FROM (
  SELECT r2.id, public.crm_match_party_by_name(r2.organization_id, r2.client_name) AS party_id
  FROM public.repair_orders r2
  WHERE r2.client_party_id IS NULL AND nullif(btrim(r2.client_name), '') IS NOT NULL
) m
WHERE r.id = m.id AND m.party_id IS NOT NULL;

UPDATE public.internal_orders o
SET client_party_id = m.party_id
FROM (
  SELECT o2.id,
         coalesce(
           (SELECT r.client_party_id FROM public.repair_orders r
            WHERE r.id = o2.repair_order_id AND r.organization_id = o2.organization_id),
           public.crm_match_party_by_name(o2.organization_id, o2.client_name)
         ) AS party_id
  FROM public.internal_orders o2
  WHERE o2.client_party_id IS NULL
    AND o2.client_kind IS DISTINCT FROM 'branch'
    AND nullif(btrim(o2.client_name), '') IS NOT NULL
) m
WHERE o.id = m.id AND m.party_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 5. Stary rejestr dostawców → CRM
-- ---------------------------------------------------------------------------

DO $migration$
DECLARE
  v_row record;
  v_party uuid;
  v_number integer;
  v_actor uuid;
BEGIN
  IF to_regclass('public.inventory_suppliers') IS NULL THEN
    RETURN;
  END IF;

  CREATE TEMP TABLE crm_supplier_map (supplier_id uuid PRIMARY KEY, party_id uuid) ON COMMIT DROP;

  FOR v_row IN
    EXECUTE 'SELECT id, organization_id, name, email, phone, status, created_by, deleted_at
             FROM public.inventory_suppliers ORDER BY created_at'
  LOOP
    v_party := NULL;

    SELECT coalesce(p.merged_into_party_id, p.id) INTO v_party
    FROM public.crm_parties p
    WHERE p.organization_id = v_row.organization_id
      AND p.deleted_at IS NULL
      AND lower(btrim(p.display_name)) = lower(btrim(v_row.name))
    ORDER BY (p.merged_into_party_id IS NULL) DESC, p.counterparty_number
    LIMIT 1;

    IF v_party IS NULL AND v_row.deleted_at IS NULL AND nullif(btrim(v_row.name), '') IS NOT NULL THEN
      v_actor := coalesce(
        v_row.created_by,
        (SELECT o.created_by FROM public.organizations o WHERE o.id = v_row.organization_id)
      );
      IF v_actor IS NULL THEN
        RAISE NOTICE 'Pomijam dostawcę % (%): brak autora', v_row.name, v_row.id;
        CONTINUE;
      END IF;

      v_party := gen_random_uuid();

      INSERT INTO public.organization_entity_number_sequences (organization_id, next_value)
      VALUES (v_row.organization_id, 1)
      ON CONFLICT (organization_id) DO NOTHING;

      SELECT greatest(
        s.next_value,
        coalesce((SELECT max(n.number) + 1 FROM public.organization_entity_numbers n
                  WHERE n.organization_id = v_row.organization_id), 1)
      )
      INTO v_number
      FROM public.organization_entity_number_sequences s
      WHERE s.organization_id = v_row.organization_id
      FOR UPDATE;

      -- crm_parties_sync_entity_number zapisuje numer i przesuwa sekwencję.
      INSERT INTO public.crm_parties (
        id, organization_id, counterparty_number, party_kind, display_name,
        email, phone, status, notes, created_by, updated_by
      )
      VALUES (
        v_party, v_row.organization_id, v_number, 'organization', left(btrim(v_row.name), 300),
        nullif(btrim(v_row.email), ''), nullif(btrim(v_row.phone), ''),
        CASE WHEN v_row.status = 'active' THEN 'active' ELSE 'inactive' END,
        'Przeniesiony ze starego rejestru dostawców.', v_actor, v_actor
      );
    END IF;

    IF v_party IS NOT NULL THEN
      INSERT INTO public.crm_party_roles (organization_id, party_id, role)
      VALUES (v_row.organization_id, v_party, 'supplier')
      ON CONFLICT (party_id, role) DO NOTHING;

      INSERT INTO crm_supplier_map (supplier_id, party_id) VALUES (v_row.id, v_party);
    END IF;
  END LOOP;

  ALTER TABLE public.inventory_purchase_orders
    DROP CONSTRAINT IF EXISTS inventory_purchase_orders_supplier_id_fkey;
  ALTER TABLE public.inventory_products
    DROP CONSTRAINT IF EXISTS inventory_products_preferred_supplier_id_fkey;
  ALTER TABLE public.inventory_reorder_rules
    DROP CONSTRAINT IF EXISTS inventory_reorder_rules_preferred_supplier_id_fkey;
  ALTER TABLE public.inventory_variants
    DROP CONSTRAINT IF EXISTS inventory_variants_default_supplier_id_fkey;

  UPDATE public.inventory_purchase_orders t SET supplier_id = m.party_id
  FROM crm_supplier_map m WHERE t.supplier_id = m.supplier_id;
  UPDATE public.inventory_products t SET preferred_supplier_id = m.party_id
  FROM crm_supplier_map m WHERE t.preferred_supplier_id = m.supplier_id;
  UPDATE public.inventory_reorder_rules t SET preferred_supplier_id = m.party_id
  FROM crm_supplier_map m WHERE t.preferred_supplier_id = m.supplier_id;
  UPDATE public.inventory_variants t SET default_supplier_id = m.party_id
  FROM crm_supplier_map m WHERE t.default_supplier_id = m.supplier_id;

  -- Odwołania do dostawców, których nie dało się przenieść: puste.
  UPDATE public.inventory_products t SET preferred_supplier_id = NULL
  WHERE t.preferred_supplier_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.crm_parties p
    WHERE p.id = t.preferred_supplier_id AND p.organization_id = t.organization_id);
  UPDATE public.inventory_reorder_rules t SET preferred_supplier_id = NULL
  WHERE t.preferred_supplier_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.crm_parties p
    WHERE p.id = t.preferred_supplier_id AND p.organization_id = t.organization_id);
  UPDATE public.inventory_variants t SET default_supplier_id = NULL
  WHERE t.default_supplier_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.crm_parties p
    WHERE p.id = t.default_supplier_id AND p.organization_id = t.organization_id);

  EXECUTE 'DROP TABLE public.inventory_suppliers';
END;
$migration$;

ALTER TABLE public.inventory_purchase_orders
  DROP CONSTRAINT IF EXISTS inventory_purchase_orders_supplier_party_fkey;
ALTER TABLE public.inventory_purchase_orders
  ADD CONSTRAINT inventory_purchase_orders_supplier_party_fkey
  FOREIGN KEY (organization_id, supplier_id)
  REFERENCES public.crm_parties (organization_id, id)
  ON DELETE RESTRICT;

ALTER TABLE public.inventory_products
  DROP CONSTRAINT IF EXISTS inventory_products_preferred_supplier_party_fkey;
ALTER TABLE public.inventory_products
  ADD CONSTRAINT inventory_products_preferred_supplier_party_fkey
  FOREIGN KEY (organization_id, preferred_supplier_id)
  REFERENCES public.crm_parties (organization_id, id)
  ON DELETE SET NULL (preferred_supplier_id);

ALTER TABLE public.inventory_reorder_rules
  DROP CONSTRAINT IF EXISTS inventory_reorder_rules_preferred_supplier_party_fkey;
ALTER TABLE public.inventory_reorder_rules
  ADD CONSTRAINT inventory_reorder_rules_preferred_supplier_party_fkey
  FOREIGN KEY (organization_id, preferred_supplier_id)
  REFERENCES public.crm_parties (organization_id, id)
  ON DELETE SET NULL (preferred_supplier_id);

ALTER TABLE public.inventory_variants
  DROP CONSTRAINT IF EXISTS inventory_variants_default_supplier_party_fkey;
ALTER TABLE public.inventory_variants
  ADD CONSTRAINT inventory_variants_default_supplier_party_fkey
  FOREIGN KEY (organization_id, default_supplier_id)
  REFERENCES public.crm_parties (organization_id, id)
  ON DELETE SET NULL (default_supplier_id);

-- ---------------------------------------------------------------------------
-- 6. Karta i użycie kontrahenta: dokumenty (uuid), zlecenia, zamówienia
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
    SELECT p_party AS id
    UNION ALL
    SELECT m.id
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
    'recent_repair_orders', coalesce((
      SELECT jsonb_agg(o ORDER BY o ->> 'created_at' DESC)
      FROM (
        SELECT jsonb_build_object(
          'id', r.id,
          'branch_id', r.branch_id,
          'order_number', r.order_number,
          'zl_number', r.zl_number,
          'status', r.status,
          'vehicle_brand', r.vehicle_brand,
          'vin', r.vin,
          'client_name', r.client_name,
          'created_at', r.created_at
        ) AS o
        FROM public.repair_orders r
        WHERE r.organization_id = p.organization_id
          AND r.client_party_id IN (SELECT ids.id FROM party_ids ids)
          AND r.deleted_at IS NULL
        ORDER BY r.created_at DESC
        LIMIT 10
      ) orders
    ), '[]'::jsonb),
    'recent_internal_orders', coalesce((
      SELECT jsonb_agg(o ORDER BY o ->> 'created_at' DESC)
      FROM (
        SELECT jsonb_build_object(
          'id', i.id,
          'branch_id', i.branch_id,
          'order_number', i.order_number,
          'external_number', i.external_number,
          'status', i.status,
          'repair_order_id', i.repair_order_id,
          'client_name', i.client_name,
          'created_at', i.created_at
        ) AS o
        FROM public.internal_orders i
        WHERE i.organization_id = p.organization_id
          AND i.client_party_id IN (SELECT ids.id FROM party_ids ids)
        ORDER BY i.created_at DESC
        LIMIT 10
      ) orders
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
      ),
      'repair_orders', (
        SELECT count(*) FROM public.repair_orders r
        WHERE r.organization_id = p.organization_id
          AND r.client_party_id IN (SELECT ids.id FROM party_ids ids)
          AND r.deleted_at IS NULL
      ),
      'internal_orders', (
        SELECT count(*) FROM public.internal_orders i
        WHERE i.organization_id = p.organization_id
          AND i.client_party_id IN (SELECT ids.id FROM party_ids ids)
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
    SELECT p_party AS id
    UNION ALL
    SELECT m.id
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
    'repair_orders', (
      SELECT count(*) FROM public.repair_orders r
      WHERE r.organization_id = p_org AND r.client_party_id IN (SELECT ids.id FROM party_ids ids)
        AND r.deleted_at IS NULL
    ),
    'internal_orders', (
      SELECT count(*) FROM public.internal_orders i
      WHERE i.organization_id = p_org AND i.client_party_id IN (SELECT ids.id FROM party_ids ids)
    ),
    'purchase_orders', (
      SELECT count(*) FROM public.inventory_purchase_orders po
      WHERE po.organization_id = p_org AND po.supplier_id = p_party AND po.deleted_at IS NULL
    ),
    'default_receipt_supplier', EXISTS (
      SELECT 1 FROM public.inventory_settings s
      WHERE s.organization_id = p_org AND s.svwms_default_counterparty_id = p_party
    )
  );
$$;

-- ---------------------------------------------------------------------------
-- Uprawnienia do funkcji
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.crm_can_quick_create_party(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_quick_create_party(uuid, jsonb, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_match_party_by_name(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_link_order_client() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_party_card(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_party_usage(uuid, uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.crm_can_quick_create_party(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_quick_create_party(uuid, jsonb, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_party_card(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_party_usage(uuid, uuid) TO authenticated;
