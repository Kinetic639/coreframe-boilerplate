-- Kombo, stage 2: group branches in the CRM.
--
-- A group branch is an ordinary CRM counterparty (role "partner") under one
-- head counterparty (parent_party_id), with a row in group_stock_branches that
-- holds what the NDC file knows it by: location name, unit code, dealer code
-- and aliases. The parts-department people are CRM persons linked with the
-- person role x_dzial_czesci ("Dział części"); their checks (verified, last
-- used, reported out of date) live in group_stock_contact_checks.
--
-- Writes go through SECURITY DEFINER functions that check the Kombo and CRM
-- permissions they need. CRM rows are created with the CRM's own functions.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

ALTER TABLE public.group_stock_settings
  ADD COLUMN IF NOT EXISTS head_party_id uuid REFERENCES public.crm_parties(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.group_stock_branches (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  party_id        uuid NOT NULL REFERENCES public.crm_parties(id) ON DELETE CASCADE,
  -- LOKALIZACJA in the NDC file, e.g. "Poznań, Lipowa VW/Seat"
  location_name   text NOT NULL CHECK (char_length(btrim(location_name)) BETWEEN 1 AND 200),
  unit_code       text CHECK (unit_code IS NULL OR char_length(unit_code) <= 20),
  dealer_code     text CHECK (dealer_code IS NULL OR char_length(dealer_code) <= 40),
  -- Other names of the same location in older files
  aliases         text[] NOT NULL DEFAULT '{}' CHECK (cardinality(aliases) <= 20),
  -- Our own branch: its warehouses are ours, not a source
  is_own          boolean NOT NULL DEFAULT false,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (party_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS group_stock_branches_location_idx
  ON public.group_stock_branches (organization_id, lower(btrim(location_name)));

CREATE TABLE IF NOT EXISTS public.group_stock_contact_checks (
  party_contact_id uuid PRIMARY KEY REFERENCES public.crm_party_contacts(id) ON DELETE CASCADE,
  organization_id  uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  verified_at      timestamptz,
  verified_by      uuid,
  last_used_at     timestamptz,
  reported_at      timestamptz,
  reported_by      uuid,
  report_reason    text CHECK (report_reason IS NULL OR char_length(report_reason) <= 300),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS group_stock_contact_checks_org_idx
  ON public.group_stock_contact_checks (organization_id);

ALTER TABLE public.group_stock_branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_stock_contact_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.group_stock_branches, public.group_stock_contact_checks FROM anon, authenticated;
GRANT SELECT ON public.group_stock_branches, public.group_stock_contact_checks TO authenticated;

DROP POLICY IF EXISTS group_stock_branches_select ON public.group_stock_branches;
CREATE POLICY group_stock_branches_select ON public.group_stock_branches
  FOR SELECT TO authenticated
  USING (public.has_permission_anywhere(organization_id, 'kombo.read'));

DROP POLICY IF EXISTS group_stock_contact_checks_select ON public.group_stock_contact_checks;
CREATE POLICY group_stock_contact_checks_select ON public.group_stock_contact_checks
  FOR SELECT TO authenticated
  USING (public.has_permission_anywhere(organization_id, 'kombo.read'));

SELECT audit.enable_tracking('public.group_stock_branches'::regclass);
SELECT audit.enable_tracking('public.group_stock_contact_checks'::regclass);

DROP TRIGGER IF EXISTS group_stock_branches_updated_at ON public.group_stock_branches;
CREATE TRIGGER group_stock_branches_updated_at
  BEFORE UPDATE ON public.group_stock_branches
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- 2. Warehouses to branches: by location name, alias, or unit + dealer code
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.group_stock_autolink(p_organization_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_count integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT (public.has_permission_anywhere(p_organization_id, 'kombo.import')
          OR public.has_permission_anywhere(p_organization_id, 'kombo.manage')) THEN
    RAISE EXCEPTION 'Missing kombo.import permission' USING ERRCODE = '42501';
  END IF;

  WITH m AS (
    SELECT DISTINCT ON (w.id) w.id AS warehouse_id, b.party_id, b.is_own
    FROM public.group_stock_warehouses w
    JOIN public.group_stock_branches b
      ON b.organization_id = w.organization_id
     AND (
       lower(btrim(b.location_name)) = lower(btrim(w.location_name))
       OR lower(btrim(w.location_name)) IN (SELECT lower(btrim(a)) FROM unnest(b.aliases) a)
       OR (b.unit_code IS NOT NULL AND b.dealer_code IS NOT NULL
           AND b.unit_code = w.unit_code AND lower(b.dealer_code) = lower(w.dealer_code))
     )
    WHERE w.organization_id = p_organization_id AND w.party_id IS NULL
    ORDER BY w.id, (lower(btrim(b.location_name)) = lower(btrim(w.location_name))) DESC
  )
  UPDATE public.group_stock_warehouses w
     SET party_id = m.party_id,
         is_own = w.is_own OR m.is_own,
         updated_at = now()
    FROM m
   WHERE w.id = m.warehouse_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Branch book import
-- ---------------------------------------------------------------------------
-- p_rows: [{ "row": 2, "location": "...", "unit_code": "31", "dealer_code": "VWO_9030",
--            "warehouses": ["Magazyn 110 (części) 31 VWO_9030", ...],
--            "address": {"street": "...", "building_number": "...", "postal_code": "...", "city": "..."} | null,
--            "phone": "...", "email": "...", "contact": "Jan Kowalski" | null, "notes": "..." }]
-- Returns { head_party_id, rows: [{row, status: created|updated|error, party_id, contact, warehouses, error}], linked }.

CREATE OR REPLACE FUNCTION public.group_stock_branch_book_import(
  p_organization_id uuid,
  p_head_name text,
  p_rows jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_head uuid;
  v_item jsonb;
  v_row integer;
  v_location text;
  v_party uuid;
  v_status text;
  v_contact text;
  v_contact_status text;
  v_linked integer;
  v_results jsonb := '[]'::jsonb;
  v_party_json jsonb;
  v_address jsonb;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.has_permission_anywhere(p_organization_id, 'kombo.manage') THEN
    RAISE EXCEPTION 'Missing kombo.manage permission' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.has_permission(p_organization_id, 'crm.parties.create')
          AND public.has_permission(p_organization_id, 'crm.parties.update')
          AND public.has_permission(p_organization_id, 'crm.contacts.create')) THEN
    RAISE EXCEPTION 'Missing CRM permissions (parties create/update, contacts create)' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 OR jsonb_array_length(p_rows) > 500 THEN
    RAISE EXCEPTION 'Branch book must have 1 to 500 rows' USING ERRCODE = '22023';
  END IF;

  -- The person role "Dział części" in the CRM settings.
  INSERT INTO public.crm_settings (organization_id, contact_roles, updated_by)
  VALUES (p_organization_id, '[{"key":"x_dzial_czesci","label":"Dział części"}]'::jsonb, v_user)
  ON CONFLICT (organization_id) DO UPDATE
    SET contact_roles = public.crm_settings.contact_roles || '[{"key":"x_dzial_czesci","label":"Dział części"}]'::jsonb,
        updated_by = v_user, updated_at = now()
    WHERE NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(public.crm_settings.contact_roles) e
      WHERE e ->> 'key' = 'x_dzial_czesci'
    );

  -- The head counterparty: the one in the settings, else a new one.
  INSERT INTO public.group_stock_settings (organization_id) VALUES (p_organization_id)
  ON CONFLICT (organization_id) DO NOTHING;
  SELECT s.head_party_id INTO v_head
  FROM public.group_stock_settings s
  JOIN public.crm_parties p ON p.id = s.head_party_id AND p.deleted_at IS NULL
  WHERE s.organization_id = p_organization_id;
  IF v_head IS NULL THEN
    v_head := public.crm_create_party(
      p_organization_id,
      jsonb_build_object(
        'display_name', coalesce(nullif(btrim(p_head_name), ''), 'Grupa (centrala)'),
        'notes', 'Centrala oddziałów grupy (Kombo).'
      ),
      ARRAY['partner']
    );
    UPDATE public.group_stock_settings
       SET head_party_id = v_head, updated_by = v_user, updated_at = now()
     WHERE organization_id = p_organization_id;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_row := nullif(v_item ->> 'row', '')::integer;
    v_location := nullif(btrim(v_item ->> 'location'), '');
    v_party := NULL;
    v_contact_status := NULL;
    BEGIN
      IF v_location IS NULL THEN
        RAISE EXCEPTION 'no_location';
      END IF;

      SELECT b.party_id INTO v_party
      FROM public.group_stock_branches b
      JOIN public.crm_parties p ON p.id = b.party_id AND p.deleted_at IS NULL
      WHERE b.organization_id = p_organization_id
        AND (lower(btrim(b.location_name)) = lower(v_location)
             OR lower(v_location) IN (SELECT lower(btrim(a)) FROM unnest(b.aliases) a))
      LIMIT 1;

      v_address := CASE WHEN jsonb_typeof(v_item -> 'address') = 'object'
                        THEN (v_item -> 'address') || '{"address_type":"registered","is_default":true}'::jsonb
                        END;

      IF v_party IS NULL THEN
        v_party_json := jsonb_build_object(
          'display_name', v_location,
          'phone', nullif(btrim(v_item ->> 'phone'), ''),
          'email', nullif(btrim(v_item ->> 'email'), ''),
          'notes', nullif(btrim(v_item ->> 'notes'), '')
        );
        v_party := public.crm_create_party(
          p_organization_id, v_party_json, ARRAY['partner'],
          CASE WHEN v_address IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_address) END
        );
        UPDATE public.crm_parties SET parent_party_id = v_head WHERE id = v_party;
        INSERT INTO public.group_stock_branches
          (organization_id, party_id, location_name, unit_code, dealer_code, created_by)
        VALUES (p_organization_id, v_party, v_location,
                nullif(btrim(v_item ->> 'unit_code'), ''), nullif(btrim(v_item ->> 'dealer_code'), ''), v_user);
        v_status := 'created';
      ELSE
        UPDATE public.crm_parties p
           SET phone = coalesce(nullif(btrim(v_item ->> 'phone'), ''), p.phone),
               email = coalesce(nullif(btrim(v_item ->> 'email'), ''), p.email),
               parent_party_id = coalesce(p.parent_party_id, CASE WHEN p.id <> v_head THEN v_head END),
               updated_by = v_user, updated_at = now()
         WHERE p.id = v_party;
        UPDATE public.group_stock_branches b
           SET unit_code = coalesce(nullif(btrim(v_item ->> 'unit_code'), ''), b.unit_code),
               dealer_code = coalesce(nullif(btrim(v_item ->> 'dealer_code'), ''), b.dealer_code)
         WHERE b.party_id = v_party;
        IF v_address IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.crm_party_addresses a WHERE a.party_id = v_party AND a.deleted_at IS NULL
        ) THEN
          PERFORM public.crm_save_party_address(p_organization_id, v_party, NULL, v_address);
        END IF;
        v_status := 'updated';
      END IF;

      -- The parts-department person, unless the branch already has one by that name.
      v_contact := nullif(btrim(v_item ->> 'contact'), '');
      IF v_contact IS NOT NULL THEN
        IF EXISTS (
          SELECT 1 FROM public.crm_party_contacts l
          JOIN public.crm_contacts c ON c.id = l.contact_id AND c.deleted_at IS NULL
          WHERE l.party_id = v_party AND l.deleted_at IS NULL
            AND lower(btrim(c.display_name)) = lower(v_contact)
        ) THEN
          v_contact_status := 'exists';
        ELSE
          PERFORM public.crm_create_party_contact(
            p_organization_id, v_party,
            jsonb_build_object(
              'display_name', v_contact,
              'first_name', split_part(v_contact, ' ', 1),
              'last_name', nullif(substr(v_contact, length(split_part(v_contact, ' ', 1)) + 2), ''),
              'email', nullif(btrim(v_item ->> 'email'), ''),
              'phone', nullif(btrim(v_item ->> 'phone'), ''),
              'job_title', 'Dział części'
            ),
            'x_dzial_czesci',
            NOT EXISTS (
              SELECT 1 FROM public.crm_party_contacts l
              WHERE l.party_id = v_party AND l.is_primary AND l.deleted_at IS NULL
            )
          );
          v_contact_status := 'created';
        END IF;
      END IF;

      -- Warehouses named in the row.
      UPDATE public.group_stock_warehouses w
         SET party_id = v_party, updated_at = now()
       WHERE w.organization_id = p_organization_id
         AND w.party_id IS DISTINCT FROM v_party
         AND lower(btrim(w.name)) IN (
           SELECT lower(btrim(x)) FROM jsonb_array_elements_text(coalesce(v_item -> 'warehouses', '[]'::jsonb)) x
         );
      GET DIAGNOSTICS v_linked = ROW_COUNT;

      v_results := v_results || jsonb_build_object(
        'row', v_row, 'status', v_status, 'party_id', v_party,
        'contact', v_contact_status, 'warehouses', v_linked
      );
    EXCEPTION WHEN OTHERS THEN
      v_results := v_results || jsonb_build_object('row', v_row, 'status', 'error', 'error', SQLERRM);
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'head_party_id', v_head,
    'rows', v_results,
    'linked', public.group_stock_autolink(p_organization_id)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Contact checks: verified, used in a request, reported out of date
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.group_stock_contact_mark(
  p_organization_id uuid,
  p_party_contact_id uuid,
  p_action text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_row public.group_stock_contact_checks%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.has_permission_anywhere(p_organization_id, 'kombo.import') THEN
    RAISE EXCEPTION 'Missing kombo.import permission' USING ERRCODE = '42501';
  END IF;
  IF p_action NOT IN ('verify', 'report', 'used') THEN
    RAISE EXCEPTION 'Unknown action' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.crm_party_contacts l
    JOIN public.group_stock_branches b ON b.party_id = l.party_id
    WHERE l.id = p_party_contact_id AND l.organization_id = p_organization_id AND l.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Not a group branch contact' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.group_stock_contact_checks AS c (party_contact_id, organization_id)
  VALUES (p_party_contact_id, p_organization_id)
  ON CONFLICT (party_contact_id) DO NOTHING;

  UPDATE public.group_stock_contact_checks c
     SET verified_at   = CASE WHEN p_action = 'verify' THEN now() ELSE c.verified_at END,
         verified_by   = CASE WHEN p_action = 'verify' THEN v_user ELSE c.verified_by END,
         reported_at   = CASE WHEN p_action = 'verify' THEN NULL
                              WHEN p_action = 'report' THEN now() ELSE c.reported_at END,
         reported_by   = CASE WHEN p_action = 'verify' THEN NULL
                              WHEN p_action = 'report' THEN v_user ELSE c.reported_by END,
         report_reason = CASE WHEN p_action = 'verify' THEN NULL
                              WHEN p_action = 'report' THEN nullif(btrim(left(p_reason, 300)), '')
                              ELSE c.report_reason END,
         last_used_at  = CASE WHEN p_action = 'used' THEN now() ELSE c.last_used_at END,
         updated_at    = now()
   WHERE c.party_contact_id = p_party_contact_id
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Branch card: codes, warehouses, what lies there over the rule, contacts
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.group_stock_branch_card(p_organization_id uuid, p_party_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_set public.group_stock_settings%ROWTYPE;
  v_import public.group_stock_imports%ROWTYPE;
  v_extra integer := 0;
  v_branch jsonb;
  v_warehouses jsonb;
  v_stale jsonb;
  v_contacts jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.has_permission_anywhere(p_organization_id, 'kombo.read') THEN
    RAISE EXCEPTION 'Missing kombo.read permission' USING ERRCODE = '42501';
  END IF;

  SELECT to_jsonb(b) INTO v_branch
  FROM public.group_stock_branches b
  WHERE b.organization_id = p_organization_id AND b.party_id = p_party_id;

  SELECT coalesce(jsonb_agg(x ORDER BY x.name), '[]'::jsonb) INTO v_warehouses
  FROM (
    SELECT w.id, w.name, w.is_own, w.included,
           count(l.id) AS lots, coalesce(sum(l.value), 0) AS value
    FROM public.group_stock_warehouses w
    LEFT JOIN public.group_stock_lots l ON l.warehouse_id = w.id
    WHERE w.organization_id = p_organization_id AND w.party_id = p_party_id
    GROUP BY w.id
  ) x;

  IF v_branch IS NULL AND v_warehouses = '[]'::jsonb THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_set FROM public.group_stock_settings WHERE organization_id = p_organization_id;
  IF NOT FOUND THEN
    v_set.reject_min_days := 270;
    v_set.reject_min_value := 300;
    v_set.value_basis := 'lot';
    v_set.count_days_to_today := true;
  END IF;
  SELECT * INTO v_import FROM public.group_stock_imports
  WHERE organization_id = p_organization_id AND status = 'done'
  ORDER BY data_date DESC, finished_at DESC LIMIT 1;
  IF FOUND AND v_set.count_days_to_today THEN
    v_extra := greatest(current_date - v_import.data_date, 0);
  END IF;

  SELECT jsonb_build_object('lots', count(*), 'value', coalesce(sum(l.value), 0),
                            'min_days', v_set.reject_min_days, 'min_value', v_set.reject_min_value)
    INTO v_stale
  FROM public.group_stock_lots l
  JOIN public.group_stock_warehouses w ON w.id = l.warehouse_id
  LEFT JOIN public.group_stock_part_warehouse pw
    ON pw.organization_id = l.organization_id AND pw.part_number_norm = l.part_number_norm
   AND pw.warehouse_id = l.warehouse_id
  WHERE w.organization_id = p_organization_id AND w.party_id = p_party_id AND w.included
    AND l.days + v_extra >= v_set.reject_min_days
    AND CASE WHEN v_set.value_basis = 'part_warehouse' THEN pw.value_total ELSE l.value END
        >= v_set.reject_min_value;

  -- People: only for those who may read CRM persons, and only organization-wide ones.
  IF public.has_permission(p_organization_id, 'crm.contacts.read') THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'link_id', l.id, 'contact_id', c.id, 'display_name', c.display_name,
             'email', c.email, 'phone', coalesce(c.phone, c.mobile), 'job_title', c.job_title,
             'relationship_type', l.relationship_type, 'is_primary', l.is_primary,
             'verified_at', k.verified_at, 'last_used_at', k.last_used_at,
             'reported_at', k.reported_at, 'report_reason', k.report_reason
           ) ORDER BY l.is_primary DESC, (l.relationship_type = 'x_dzial_czesci') DESC, c.display_name), '[]'::jsonb)
      INTO v_contacts
    FROM public.crm_party_contacts l
    JOIN public.crm_contacts c ON c.id = l.contact_id AND c.deleted_at IS NULL
    LEFT JOIN public.group_stock_contact_checks k ON k.party_contact_id = l.id
    WHERE l.party_id = p_party_id AND l.organization_id = p_organization_id
      AND l.deleted_at IS NULL AND c.visibility_scope = 'organization';
  END IF;

  RETURN jsonb_build_object(
    'branch', v_branch,
    'warehouses', v_warehouses,
    'stale', v_stale,
    'contacts', v_contacts,
    'data_date', v_import.data_date
  );
END;
$$;

REVOKE ALL ON FUNCTION public.group_stock_autolink(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.group_stock_branch_book_import(uuid, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.group_stock_contact_mark(uuid, uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.group_stock_branch_card(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_stock_autolink(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.group_stock_branch_book_import(uuid, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.group_stock_contact_mark(uuid, uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.group_stock_branch_card(uuid, uuid) TO authenticated;
