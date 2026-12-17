-- JPK_MAG(2) export and invoice / KSeF number on posted documents.
--
-- 1. organization_tax_profiles: the data JPK needs about the company (NIP,
--    name, address, tax office, method of stock records). Read with
--    warehouse.reports.read or warehouse.settings.manage, written only
--    through organization_tax_profile_upsert (warehouse.settings.manage).
-- 2. inventory_movement_headers.invoice_date and a fill-once RPC
--    inventory_set_document_invoice for invoice number, KSeF number and
--    invoice date on posted PZ/WZ/RW-type documents. The immutable-header
--    trigger lets these three columns go from NULL to a value, nothing else.
-- 3. inventory_jpk_mag_export(org, warehouse, from, to): the documents of
--    one magazyn in a period, grouped into JPK_MAG sections, as jsonb. The
--    XML is built in the app.

-- 1. Tax profile -------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.organization_tax_profiles (
  id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  nip text NOT NULL CHECK (nip ~ '^[0-9]{10}$'),
  full_name text NOT NULL CHECK (length(trim(full_name)) BETWEEN 1 AND 240),
  regon text CHECK (regon IS NULL OR regon ~ '^([0-9]{9}|[0-9]{14})$'),
  wojewodztwo text NOT NULL CHECK (length(trim(wojewodztwo)) BETWEEN 1 AND 36),
  powiat text NOT NULL CHECK (length(trim(powiat)) BETWEEN 1 AND 36),
  gmina text NOT NULL CHECK (length(trim(gmina)) BETWEEN 1 AND 36),
  ulica text CHECK (ulica IS NULL OR length(trim(ulica)) BETWEEN 1 AND 65),
  nr_domu text NOT NULL CHECK (length(trim(nr_domu)) BETWEEN 1 AND 9),
  nr_lokalu text CHECK (nr_lokalu IS NULL OR length(trim(nr_lokalu)) BETWEEN 1 AND 10),
  miejscowosc text NOT NULL CHECK (length(trim(miejscowosc)) BETWEEN 1 AND 56),
  kod_pocztowy text NOT NULL CHECK (kod_pocztowy ~ '^[0-9]{2}-[0-9]{3}$'),
  kod_urzedu text NOT NULL CHECK (kod_urzedu ~ '^[0-9]{4}$'),
  jpk_mag_method smallint NOT NULL DEFAULT 2 CHECK (jpk_mag_method BETWEEN 1 AND 4),
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.organization_tax_profiles ENABLE ROW LEVEL SECURITY;

-- Changes of the company data go to the audit trail.
SELECT audit.enable_tracking('public.organization_tax_profiles'::regclass);

REVOKE ALL ON public.organization_tax_profiles FROM anon, authenticated;
GRANT SELECT ON public.organization_tax_profiles TO authenticated;

DROP POLICY IF EXISTS organization_tax_profiles_select ON public.organization_tax_profiles;
CREATE POLICY organization_tax_profiles_select ON public.organization_tax_profiles
  FOR SELECT TO authenticated
  USING (
    public.has_permission_anywhere(organization_id, 'warehouse.reports.read')
    OR public.has_permission(organization_id, 'warehouse.settings.manage')
  );

CREATE OR REPLACE FUNCTION public.organization_tax_profile_upsert(
  p_organization_id uuid,
  p_profile jsonb
) RETURNS public.organization_tax_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_row public.organization_tax_profiles;
  v_method smallint;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.has_permission(p_organization_id, 'warehouse.settings.manage') THEN
    RAISE EXCEPTION 'Missing warehouse.settings.manage permission' USING ERRCODE = '42501';
  END IF;

  v_method := COALESCE(NULLIF(p_profile->>'jpk_mag_method', '')::smallint, 2);

  INSERT INTO public.organization_tax_profiles AS t (
    organization_id, nip, full_name, regon, wojewodztwo, powiat, gmina, ulica,
    nr_domu, nr_lokalu, miejscowosc, kod_pocztowy, kod_urzedu, jpk_mag_method, updated_by
  ) VALUES (
    p_organization_id,
    regexp_replace(COALESCE(p_profile->>'nip', ''), '[^0-9]', '', 'g'),
    trim(COALESCE(p_profile->>'full_name', '')),
    NULLIF(regexp_replace(COALESCE(p_profile->>'regon', ''), '[^0-9]', '', 'g'), ''),
    trim(COALESCE(p_profile->>'wojewodztwo', '')),
    trim(COALESCE(p_profile->>'powiat', '')),
    trim(COALESCE(p_profile->>'gmina', '')),
    NULLIF(trim(COALESCE(p_profile->>'ulica', '')), ''),
    trim(COALESCE(p_profile->>'nr_domu', '')),
    NULLIF(trim(COALESCE(p_profile->>'nr_lokalu', '')), ''),
    trim(COALESCE(p_profile->>'miejscowosc', '')),
    trim(COALESCE(p_profile->>'kod_pocztowy', '')),
    trim(COALESCE(p_profile->>'kod_urzedu', '')),
    v_method,
    auth.uid()
  )
  ON CONFLICT (organization_id) DO UPDATE SET
    nip = EXCLUDED.nip,
    full_name = EXCLUDED.full_name,
    regon = EXCLUDED.regon,
    wojewodztwo = EXCLUDED.wojewodztwo,
    powiat = EXCLUDED.powiat,
    gmina = EXCLUDED.gmina,
    ulica = EXCLUDED.ulica,
    nr_domu = EXCLUDED.nr_domu,
    nr_lokalu = EXCLUDED.nr_lokalu,
    miejscowosc = EXCLUDED.miejscowosc,
    kod_pocztowy = EXCLUDED.kod_pocztowy,
    kod_urzedu = EXCLUDED.kod_urzedu,
    jpk_mag_method = EXCLUDED.jpk_mag_method,
    updated_by = EXCLUDED.updated_by,
    updated_at = now()
  RETURNING t.* INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.organization_tax_profile_upsert(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.organization_tax_profile_upsert(uuid, jsonb) TO authenticated;

-- 2. Invoice / KSeF on posted documents --------------------------------------

ALTER TABLE public.inventory_movement_headers
  ADD COLUMN IF NOT EXISTS invoice_date date;

DO $do$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'inventory_movement_headers_ksef_reference_format'
  ) THEN
    ALTER TABLE public.inventory_movement_headers
      ADD CONSTRAINT inventory_movement_headers_ksef_reference_format CHECK (
        ksef_reference IS NULL OR ksef_reference ~
          '^([1-9](([0-9][1-9])|([1-9][0-9]))[0-9]{7}|M[0-9]{9}|[A-Z]{3}[0-9]{7})-(20[2-9][0-9]|2[1-9][0-9]{2}|[3-9][0-9]{3})(0[1-9]|1[0-2])(0[1-9]|[1-2][0-9]|3[0-1])-([0-9A-F]{6})-?([0-9A-F]{6})-([0-9A-F]{2})$'
      ) NOT VALID;
  END IF;
END
$do$;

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
  v_invoice_cols text[] := ARRAY[
    'invoice_reference', 'ksef_reference', 'invoice_date', 'updated_at'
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

    -- Faktura i numer KSeF: tylko z pustego na wartość, przez
    -- inventory_set_document_invoice (flaga transakcji).
    IF OLD.status IN ('posted', 'reversed')
       AND NEW.status = OLD.status
       AND current_setting('inventory.invoice_fill', true) = 'on'
       AND (to_jsonb(NEW) - v_invoice_cols) = (to_jsonb(OLD) - v_invoice_cols)
       AND (OLD.invoice_reference IS NULL OR NEW.invoice_reference IS NOT DISTINCT FROM OLD.invoice_reference)
       AND (OLD.ksef_reference IS NULL OR NEW.ksef_reference IS NOT DISTINCT FROM OLD.ksef_reference)
       AND (OLD.invoice_date IS NULL OR NEW.invoice_date IS NOT DISTINCT FROM OLD.invoice_date)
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

CREATE OR REPLACE FUNCTION public.inventory_set_document_invoice(
  p_actor_user_id uuid,
  p_organization_id uuid,
  p_movement_id uuid,
  p_invoice_reference text,
  p_ksef_reference text,
  p_invoice_date date
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_h record;
  v_invoice text := NULLIF(trim(COALESCE(p_invoice_reference, '')), '');
  v_ksef text := NULLIF(upper(trim(COALESCE(p_ksef_reference, ''))), '');
BEGIN
  IF p_actor_user_id IS NULL OR p_actor_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'p_actor_user_id must match the authenticated caller' USING ERRCODE = '28000';
  END IF;

  SELECT id, branch_id, status, movement_type_code, invoice_reference, ksef_reference, invoice_date
  INTO v_h
  FROM public.inventory_movement_headers
  WHERE id = p_movement_id AND organization_id = p_organization_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.has_branch_permission(p_organization_id, v_h.branch_id, 'warehouse.inventory.operate') THEN
    RAISE EXCEPTION 'Missing warehouse.inventory.operate permission' USING ERRCODE = '42501';
  END IF;

  IF v_h.status NOT IN ('posted', 'reversed') THEN
    RAISE EXCEPTION 'Only a posted document takes an invoice' USING ERRCODE = '55000';
  END IF;

  IF v_h.movement_type_code NOT IN ('101', '102', '122', '201', '202', '261', '262', '291', '551') THEN
    RAISE EXCEPTION 'This document type takes no invoice' USING ERRCODE = '22023';
  END IF;

  IF v_invoice IS NULL AND v_ksef IS NULL AND p_invoice_date IS NULL THEN
    RAISE EXCEPTION 'Give an invoice number, KSeF number or invoice date' USING ERRCODE = '22023';
  END IF;

  IF v_invoice IS NOT NULL AND length(v_invoice) > 256 THEN
    RAISE EXCEPTION 'Invoice number too long' USING ERRCODE = '22023';
  END IF;

  IF v_ksef IS NOT NULL AND v_ksef !~
    '^([1-9](([0-9][1-9])|([1-9][0-9]))[0-9]{7}|M[0-9]{9}|[A-Z]{3}[0-9]{7})-(20[2-9][0-9]|2[1-9][0-9]{2}|[3-9][0-9]{3})(0[1-9]|1[0-2])(0[1-9]|[1-2][0-9]|3[0-1])-([0-9A-F]{6})-?([0-9A-F]{6})-([0-9A-F]{2})$'
  THEN
    RAISE EXCEPTION 'Invalid KSeF number' USING ERRCODE = '22023';
  END IF;

  IF (v_invoice IS NOT NULL AND v_h.invoice_reference IS NOT NULL AND v_h.invoice_reference <> v_invoice)
     OR (v_ksef IS NOT NULL AND v_h.ksef_reference IS NOT NULL AND v_h.ksef_reference <> v_ksef)
     OR (p_invoice_date IS NOT NULL AND v_h.invoice_date IS NOT NULL AND v_h.invoice_date <> p_invoice_date)
  THEN
    RAISE EXCEPTION 'The invoice data is already set and cannot be changed' USING ERRCODE = '55000';
  END IF;

  PERFORM set_config('inventory.invoice_fill', 'on', true);

  UPDATE public.inventory_movement_headers
  SET invoice_reference = COALESCE(invoice_reference, v_invoice),
      ksef_reference = COALESCE(ksef_reference, v_ksef),
      invoice_date = COALESCE(invoice_date, p_invoice_date),
      updated_at = now()
  WHERE id = v_h.id
  RETURNING invoice_reference, ksef_reference, invoice_date
  INTO v_h.invoice_reference, v_h.ksef_reference, v_h.invoice_date;

  PERFORM set_config('inventory.invoice_fill', 'off', true);

  RETURN jsonb_build_object(
    'movement_id', p_movement_id,
    'invoice_reference', v_h.invoice_reference,
    'ksef_reference', v_h.ksef_reference,
    'invoice_date', v_h.invoice_date
  );
END;
$$;

REVOKE ALL ON FUNCTION public.inventory_set_document_invoice(uuid, uuid, uuid, text, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_set_document_invoice(uuid, uuid, uuid, text, text, date) TO authenticated;

-- 3. JPK_MAG export -----------------------------------------------------------
--
-- Source: inventory_warehouse_ledger, which holds every stock change per
-- magazyn. A line's net change in the magazyn decides whether it belongs
-- (shelf moves inside one magazyn net to zero and drop out). The section
-- comes from the document type (a storno takes its original's), so
-- corrections and storno show as negative quantities in the section of
-- the document they correct; transfers go to MMWE / MMWY by direction.

CREATE OR REPLACE FUNCTION public.inventory_jpk_mag_section(p_code text, p_delta numeric)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT CASE
    WHEN p_code IN ('101', '102') THEN 'PZ'
    WHEN p_code IN ('501', '561', '401') THEN 'PW'
    WHEN p_code IN ('201', '202', '122') THEN 'WZ'
    WHEN p_code IN ('261', '262', '291', '551', '402') THEN 'RW'
    WHEN p_delta > 0 THEN 'MMWE'
    ELSE 'MMWY'
  END;
$$;

CREATE OR REPLACE FUNCTION public.inventory_jpk_mag_export(
  p_organization_id uuid,
  p_warehouse_id uuid,
  p_date_from date,
  p_date_to date
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_wh record;
  v_profile jsonb;
  v_documents jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_date_from IS NULL OR p_date_to IS NULL OR p_date_to < p_date_from THEN
    RAISE EXCEPTION 'Give a valid period' USING ERRCODE = '22023';
  END IF;

  SELECT w.id, w.branch_id, w.code, w.name INTO v_wh
  FROM public.unit_warehouses w
  WHERE w.id = p_warehouse_id AND w.organization_id = p_organization_id AND w.deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Warehouse not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.has_branch_permission(p_organization_id, v_wh.branch_id, 'warehouse.reports.read') THEN
    RAISE EXCEPTION 'Missing warehouse.reports.read permission' USING ERRCODE = '42501';
  END IF;

  SELECT to_jsonb(t) - 'id' - 'updated_by' - 'created_at' INTO v_profile
  FROM public.organization_tax_profiles t
  WHERE t.organization_id = p_organization_id;

  WITH net AS (
    SELECT wl.movement_id, wl.movement_line_id, sum(wl.quantity_delta) AS delta
    FROM public.inventory_warehouse_ledger wl
    WHERE wl.organization_id = p_organization_id
      AND wl.warehouse_id = p_warehouse_id
    GROUP BY wl.movement_id, wl.movement_line_id
    HAVING sum(wl.quantity_delta) <> 0
  ),
  lines AS (
    SELECT
      h.id AS movement_id,
      public.inventory_jpk_mag_section(
        CASE WHEN h.movement_type_code = '900' THEN COALESCE(o.movement_type_code, '900')
             ELSE h.movement_type_code END,
        n.delta
      ) AS section,
      n.delta,
      ml.line_number,
      ml.quantity AS line_quantity,
      ml.unit_cost,
      COALESCE(ml.snapshot_sku, v.sku) AS code,
      COALESCE(NULLIF(ml.snapshot_product_name, ''), v.name, p.name, '-') AS name,
      COALESCE(ml.snapshot_unit_code, u.code) AS line_unit,
      bu.code AS base_unit
    FROM net n
    JOIN public.inventory_movement_headers h ON h.id = n.movement_id
    JOIN public.inventory_movement_lines ml ON ml.id = n.movement_line_id
    LEFT JOIN public.inventory_movement_headers o ON o.id = h.original_movement_id
    LEFT JOIN public.inventory_variants v ON v.id = ml.variant_id
    LEFT JOIN public.inventory_products p ON p.id = v.product_id
    LEFT JOIN public.inventory_units u ON u.id = ml.unit_id
    LEFT JOIN public.inventory_units bu ON bu.id = p.base_unit_id
    WHERE h.organization_id = p_organization_id
      AND h.status IN ('posted', 'reversed')
      AND h.deleted_at IS NULL
      AND COALESCE(h.operation_date, h.document_date, h.posted_at::date)
          BETWEEN p_date_from AND p_date_to
  ),
  priced AS (
    SELECT
      l.*,
      CASE WHEN l.section IN ('PZ', 'PW', 'MMWE') THEN l.delta ELSE -l.delta END AS quantity,
      CASE WHEN abs(l.delta) = l.line_quantity THEN l.line_unit ELSE COALESCE(l.base_unit, l.line_unit) END AS unit,
      CASE WHEN abs(l.delta) = l.line_quantity THEN l.unit_cost END AS price
    FROM lines l
  ),
  docs AS (
    SELECT
      h.id AS movement_id,
      pr.section,
      h.document_number,
      h.movement_type_code,
      COALESCE(h.document_date, h.posted_at::date) AS document_date,
      COALESCE(h.operation_date, h.document_date, h.posted_at::date) AS operation_date,
      CASE
        WHEN pr.section IN ('PZ', 'MMWE') THEN COALESCE(
          NULLIF(h.sender_name, ''), NULLIF(h.counterparty_name, ''),
          (SELECT w2.name FROM public.inventory_warehouse_ledger wl2
             JOIN public.unit_warehouses w2 ON w2.id = wl2.warehouse_id
           WHERE wl2.movement_id = h.id AND wl2.warehouse_id <> p_warehouse_id LIMIT 1))
        WHEN pr.section = 'PW' THEN NULL
        ELSE COALESCE(
          NULLIF(h.recipient_name, ''), NULLIF(h.counterparty_name, ''),
          (SELECT w2.name FROM public.inventory_warehouse_ledger wl2
             JOIN public.unit_warehouses w2 ON w2.id = wl2.warehouse_id
           WHERE wl2.movement_id = h.id AND wl2.warehouse_id <> p_warehouse_id LIMIT 1))
      END AS counterparty,
      h.invoice_reference,
      h.ksef_reference,
      h.invoice_date,
      CASE WHEN bool_and(pr.price IS NOT NULL)
           THEN round(sum(round(pr.quantity * pr.price, 2)), 2) END AS total_value,
      jsonb_agg(jsonb_build_object(
        'line_number', pr.line_number,
        'code', pr.code,
        'name', pr.name,
        'quantity', pr.quantity,
        'unit', pr.unit,
        'unit_price', pr.price,
        'value', CASE WHEN pr.price IS NOT NULL THEN round(pr.quantity * pr.price, 2) END
      ) ORDER BY pr.line_number) AS lines
    FROM priced pr
    JOIN public.inventory_movement_headers h ON h.id = pr.movement_id
    GROUP BY h.id, pr.section
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'movement_id', d.movement_id,
    'section', d.section,
    'document_number', d.document_number,
    'movement_type_code', d.movement_type_code,
    'document_date', d.document_date,
    'operation_date', d.operation_date,
    'counterparty', d.counterparty,
    'invoice_reference', d.invoice_reference,
    'ksef_reference', d.ksef_reference,
    'invoice_date', d.invoice_date,
    'total_value', d.total_value,
    'lines', d.lines
  ) ORDER BY d.section, d.operation_date, d.document_number), '[]'::jsonb)
  INTO v_documents
  FROM docs d;

  RETURN jsonb_build_object(
    'organization_id', p_organization_id,
    'warehouse', jsonb_build_object('id', v_wh.id, 'code', v_wh.code, 'name', v_wh.name),
    'date_from', p_date_from,
    'date_to', p_date_to,
    'profile', v_profile,
    'documents', v_documents
  );
END;
$$;

REVOKE ALL ON FUNCTION public.inventory_jpk_mag_export(uuid, uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_jpk_mag_export(uuid, uuid, date, date) TO authenticated;
