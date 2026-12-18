-- =============================================================================
-- Kombo, stage 1: group stock from the NDC file ("Wyszukiwarka numerów
-- katalogowych_NDC"). The file lists the lots lying in every branch of the
-- group. AutoStacja rejects an order line while another branch holds a lot of
-- that part older than 270 days and worth at least 300 zł; Kombo shows where.
--
-- One import a day. The browser parses the file and sends rows in chunks to a
-- staging table; group_stock_import_finish swaps the current lots in one
-- transaction and keeps only the differences against the previous import
-- (group_stock_movements), so history grows by thousands of rows a day, not by
-- the whole file.
--
-- Permissions (access module "kombo", plan module "tools"):
--   kombo.read   - search, imports, warehouses, settings
--   kombo.import - upload the file
--   kombo.manage - warehouse dictionary and the rejection rule
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Permissions and access levels
-- ---------------------------------------------------------------------------
INSERT INTO public.permissions (slug, name, category, action)
VALUES
  ('kombo.read', 'Kombo Read', 'kombo', 'read'),
  ('kombo.import', 'Kombo Import', 'kombo', 'import'),
  ('kombo.manage', 'Kombo Manage', 'kombo', 'manage')
ON CONFLICT (slug) DO NOTHING;

-- The trigger on module_access_levels reapplies every role.
INSERT INTO public.module_access_levels (module, level, rank, erp, permission_slug) VALUES
  ('kombo', 'view', 1, true, 'kombo.read'),
  ('kombo', 'work', 2, true, 'kombo.import'),
  ('kombo', 'manage', 3, true, 'kombo.manage')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Part number normalization: upper case, only A-Z and 0-9
--    ("XA0 141 575 BJ" and "xa0141575bj" are the same part)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.group_stock_norm(p_number text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO ''
AS $$
  SELECT nullif(upper(regexp_replace(coalesce(p_number, ''), '[^A-Za-z0-9]', '', 'g')), '');
$$;

GRANT EXECUTE ON FUNCTION public.group_stock_norm(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.group_stock_settings (
  organization_id     uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- AutoStacja rejects an order line when a lot elsewhere is this old ...
  reject_min_days     integer NOT NULL DEFAULT 270 CHECK (reject_min_days BETWEEN 1 AND 3650),
  -- ... and worth at least this much (purchase value from the file)
  reject_min_value    numeric(12,2) NOT NULL DEFAULT 300 CHECK (reject_min_value >= 0),
  -- 'lot': value of the single lot; 'part_warehouse': all lots of the part in that warehouse
  value_basis         text NOT NULL DEFAULT 'lot' CHECK (value_basis IN ('lot', 'part_warehouse')),
  warn_days           integer NOT NULL DEFAULT 180 CHECK (warn_days BETWEEN 1 AND 3650),
  stale_after_days    integer NOT NULL DEFAULT 3 CHECK (stale_after_days BETWEEN 1 AND 60),
  -- Do not suggest a lot whose part has nothing available (ILOSC_DYSP = 0)
  skip_unavailable    boolean NOT NULL DEFAULT true,
  -- Days in the file are as of the file date; add the days since then
  count_days_to_today boolean NOT NULL DEFAULT true,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  updated_by          uuid
);

COMMENT ON TABLE public.group_stock_settings IS
  'Kombo rule per organization. No row = defaults (270 days, 300 zł, per lot).';

CREATE TABLE IF NOT EXISTS public.group_stock_imports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  file_name        text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 255),
  file_sha256      text NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  -- Date of the data, from the file's "Data" and "Dzień" columns
  data_date        date NOT NULL,
  status           text NOT NULL DEFAULT 'staging'
                   CHECK (status IN ('staging', 'done', 'failed')),
  rows_expected    integer NOT NULL CHECK (rows_expected BETWEEN 0 AND 1000000),
  rows_received    integer NOT NULL DEFAULT 0,
  lots_count       integer,
  parts_count      integer,
  warehouses_count integer,
  total_value      numeric(16,2),
  -- Differences against the previous import (null for the first one)
  previous_import_id uuid REFERENCES public.group_stock_imports(id) ON DELETE SET NULL,
  lots_added       integer,
  lots_removed     integer,
  qty_out          numeric(16,3),
  qty_in           numeric(16,3),
  error            text,
  created_by       uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  finished_at      timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS group_stock_imports_org_sha_done_unique
  ON public.group_stock_imports (organization_id, file_sha256) WHERE status = 'done';
CREATE INDEX IF NOT EXISTS group_stock_imports_org_date_idx
  ON public.group_stock_imports (organization_id, data_date DESC, finished_at DESC)
  WHERE status = 'done';

-- Rows of an import that is still being uploaded; deleted when it ends.
CREATE TABLE IF NOT EXISTS public.group_stock_import_rows (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  import_id     uuid NOT NULL REFERENCES public.group_stock_imports(id) ON DELETE CASCADE,
  location_name text,
  part_number   text NOT NULL,
  part_name     text,
  doc_number    text,
  doc_date      date,
  qty           numeric(14,3) NOT NULL,
  value         numeric(14,2) NOT NULL,
  days          integer NOT NULL,
  warehouse     text NOT NULL,
  autopart      text,
  qty_available numeric(14,3),
  vgp_group     text
);

CREATE INDEX IF NOT EXISTS group_stock_import_rows_import_idx
  ON public.group_stock_import_rows (import_id);

CREATE TABLE IF NOT EXISTS public.group_stock_warehouses (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- Full name from the file, e.g. "Magazyn 115 (blacharnia części) 31 VWO_9030"
  name                 text NOT NULL,
  code                 text,   -- 115
  kind                 text,   -- blacharnia części
  unit_code            text,   -- 31
  dealer_code          text,   -- VWO_9030
  location_name        text,   -- LOKALIZACJA from the file
  -- The group branch (CRM party) this warehouse belongs to
  party_id             uuid REFERENCES public.crm_parties(id) ON DELETE SET NULL,
  -- One of our own warehouses: not a source, counts as "we have it"
  is_own               boolean NOT NULL DEFAULT false,
  -- Taken into account by the search
  included             boolean NOT NULL DEFAULT true,
  first_seen_import_id uuid REFERENCES public.group_stock_imports(id) ON DELETE SET NULL,
  last_seen_import_id  uuid REFERENCES public.group_stock_imports(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, name)
);

CREATE INDEX IF NOT EXISTS group_stock_warehouses_party_idx
  ON public.group_stock_warehouses (party_id) WHERE party_id IS NOT NULL;

-- Current lots (from the latest import only).
CREATE TABLE IF NOT EXISTS public.group_stock_lots (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  warehouse_id     uuid NOT NULL REFERENCES public.group_stock_warehouses(id) ON DELETE CASCADE,
  part_number_norm text NOT NULL,
  part_number      text NOT NULL,
  part_name        text,
  doc_number       text NOT NULL DEFAULT '',
  doc_date         date,
  qty              numeric(14,3) NOT NULL,
  value            numeric(14,2) NOT NULL,
  -- Days lying, as of the import's data_date
  days             integer NOT NULL,
  autopart         text,
  vgp_group        text,
  first_import_id  uuid REFERENCES public.group_stock_imports(id) ON DELETE SET NULL,
  import_id        uuid NOT NULL REFERENCES public.group_stock_imports(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS group_stock_lots_org_part_idx
  ON public.group_stock_lots (organization_id, part_number_norm);
CREATE INDEX IF NOT EXISTS group_stock_lots_warehouse_idx
  ON public.group_stock_lots (warehouse_id);

-- Part + warehouse: available quantity (ILOSC_DYSP) and totals.
CREATE TABLE IF NOT EXISTS public.group_stock_part_warehouse (
  organization_id  uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  warehouse_id     uuid NOT NULL REFERENCES public.group_stock_warehouses(id) ON DELETE CASCADE,
  part_number_norm text NOT NULL,
  qty_available    numeric(14,3),
  qty_total        numeric(14,3) NOT NULL,
  value_total      numeric(14,2) NOT NULL,
  oldest_days      integer NOT NULL,
  lots             integer NOT NULL,
  import_id        uuid NOT NULL REFERENCES public.group_stock_imports(id) ON DELETE CASCADE,
  PRIMARY KEY (organization_id, part_number_norm, warehouse_id)
);

-- What changed between two imports, per part and warehouse.
CREATE TABLE IF NOT EXISTS public.group_stock_movements (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id    uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  import_id          uuid NOT NULL REFERENCES public.group_stock_imports(id) ON DELETE CASCADE,
  previous_import_id uuid REFERENCES public.group_stock_imports(id) ON DELETE SET NULL,
  data_date          date NOT NULL,
  warehouse_id       uuid NOT NULL REFERENCES public.group_stock_warehouses(id) ON DELETE CASCADE,
  part_number_norm   text NOT NULL,
  -- Left the warehouse (sold, moved away, counted down)
  qty_out            numeric(14,3) NOT NULL DEFAULT 0,
  value_out          numeric(14,2) NOT NULL DEFAULT 0,
  -- Came in, with the document kinds of the new lots (PZ, MM+, MMJ+, INWP ...)
  qty_in             numeric(14,3) NOT NULL DEFAULT 0,
  in_kinds           text[] NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS group_stock_movements_org_part_idx
  ON public.group_stock_movements (organization_id, part_number_norm, data_date DESC);
CREATE INDEX IF NOT EXISTS group_stock_movements_import_idx
  ON public.group_stock_movements (import_id);

-- ---------------------------------------------------------------------------
-- 4. RLS: read with kombo.read (import rows: kombo.import); writes only
--    through the functions below
-- ---------------------------------------------------------------------------
ALTER TABLE public.group_stock_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_stock_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_stock_import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_stock_warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_stock_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_stock_part_warehouse ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_stock_movements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.group_stock_settings, public.group_stock_imports,
  public.group_stock_import_rows, public.group_stock_warehouses, public.group_stock_lots,
  public.group_stock_part_warehouse, public.group_stock_movements
  FROM anon, authenticated;
GRANT SELECT ON public.group_stock_settings, public.group_stock_imports,
  public.group_stock_warehouses, public.group_stock_lots,
  public.group_stock_part_warehouse, public.group_stock_movements
  TO authenticated;

DROP POLICY IF EXISTS group_stock_settings_select ON public.group_stock_settings;
CREATE POLICY group_stock_settings_select ON public.group_stock_settings
  FOR SELECT TO authenticated
  USING (public.has_permission_anywhere(organization_id, 'kombo.read'));

DROP POLICY IF EXISTS group_stock_imports_select ON public.group_stock_imports;
CREATE POLICY group_stock_imports_select ON public.group_stock_imports
  FOR SELECT TO authenticated
  USING (public.has_permission_anywhere(organization_id, 'kombo.read'));

DROP POLICY IF EXISTS group_stock_warehouses_select ON public.group_stock_warehouses;
CREATE POLICY group_stock_warehouses_select ON public.group_stock_warehouses
  FOR SELECT TO authenticated
  USING (public.has_permission_anywhere(organization_id, 'kombo.read'));

DROP POLICY IF EXISTS group_stock_lots_select ON public.group_stock_lots;
CREATE POLICY group_stock_lots_select ON public.group_stock_lots
  FOR SELECT TO authenticated
  USING (public.has_permission_anywhere(organization_id, 'kombo.read'));

DROP POLICY IF EXISTS group_stock_part_warehouse_select ON public.group_stock_part_warehouse;
CREATE POLICY group_stock_part_warehouse_select ON public.group_stock_part_warehouse
  FOR SELECT TO authenticated
  USING (public.has_permission_anywhere(organization_id, 'kombo.read'));

DROP POLICY IF EXISTS group_stock_movements_select ON public.group_stock_movements;
CREATE POLICY group_stock_movements_select ON public.group_stock_movements
  FOR SELECT TO authenticated
  USING (public.has_permission_anywhere(organization_id, 'kombo.read'));

-- group_stock_import_rows: no policy, no grant (only the functions touch it).

-- ---------------------------------------------------------------------------
-- 5. Audit trail: the settings and the warehouse dictionary are edited by
--    people; imports are their own log; lots, totals and movements are derived
-- ---------------------------------------------------------------------------
SELECT audit.enable_tracking('public.group_stock_settings'::regclass);
SELECT audit.enable_tracking('public.group_stock_warehouses'::regclass);

-- ---------------------------------------------------------------------------
-- 6. Import: begin
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.group_stock_import_begin(
  p_organization_id uuid,
  p_file_name text,
  p_file_sha256 text,
  p_data_date date,
  p_rows_expected integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_dup public.group_stock_imports%ROWTYPE;
  v_latest date;
  v_id uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.has_permission_anywhere(p_organization_id, 'kombo.import') THEN
    RAISE EXCEPTION 'Missing kombo.import permission' USING ERRCODE = '42501';
  END IF;
  IF p_file_sha256 IS NULL OR p_file_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid file fingerprint' USING ERRCODE = '22023';
  END IF;
  IF p_data_date IS NULL OR p_data_date > current_date + 1 THEN
    RAISE EXCEPTION 'Invalid data date' USING ERRCODE = '22023';
  END IF;
  IF p_rows_expected IS NULL OR p_rows_expected < 1 OR p_rows_expected > 1000000 THEN
    RAISE EXCEPTION 'Invalid row count' USING ERRCODE = '22023';
  END IF;

  -- Serialize imports of one organization
  PERFORM pg_advisory_xact_lock(hashtextextended('group_stock:' || p_organization_id::text, 0));

  SELECT * INTO v_dup FROM public.group_stock_imports
  WHERE organization_id = p_organization_id AND file_sha256 = p_file_sha256 AND status = 'done';
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'duplicate', 'import_id', v_dup.id,
                              'data_date', v_dup.data_date, 'finished_at', v_dup.finished_at);
  END IF;

  SELECT max(data_date) INTO v_latest FROM public.group_stock_imports
  WHERE organization_id = p_organization_id AND status = 'done';
  IF v_latest IS NOT NULL AND p_data_date < v_latest THEN
    RETURN jsonb_build_object('status', 'older', 'latest_data_date', v_latest);
  END IF;

  -- An unfinished upload of the same person is abandoned
  UPDATE public.group_stock_imports
  SET status = 'failed', error = 'abandoned', finished_at = now()
  WHERE organization_id = p_organization_id AND created_by = v_user AND status = 'staging';
  DELETE FROM public.group_stock_import_rows r
  USING public.group_stock_imports i
  WHERE r.import_id = i.id AND i.organization_id = p_organization_id
    AND i.status = 'failed' AND i.error = 'abandoned';

  INSERT INTO public.group_stock_imports
    (organization_id, file_name, file_sha256, data_date, rows_expected, created_by)
  VALUES (p_organization_id, left(p_file_name, 255), p_file_sha256, p_data_date, p_rows_expected, v_user)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('status', 'started', 'import_id', v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.group_stock_import_begin(uuid, text, text, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_stock_import_begin(uuid, text, text, date, integer) TO authenticated;

-- ---------------------------------------------------------------------------
-- 7. Import: a chunk of rows
--    Keys are short to keep chunks small: l n nm d dd q v dz m a qa g
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.group_stock_import_add_rows(
  p_import_id uuid,
  p_rows jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_imp public.group_stock_imports%ROWTYPE;
  v_count integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO v_imp FROM public.group_stock_imports WHERE id = p_import_id FOR UPDATE;
  IF NOT FOUND OR v_imp.created_by <> auth.uid() THEN
    RAISE EXCEPTION 'Import not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.has_permission_anywhere(v_imp.organization_id, 'kombo.import') THEN
    RAISE EXCEPTION 'Missing kombo.import permission' USING ERRCODE = '42501';
  END IF;
  IF v_imp.status <> 'staging' THEN
    RAISE EXCEPTION 'Import is not open' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 10000 THEN
    RAISE EXCEPTION 'Send at most 10000 rows at a time' USING ERRCODE = '22023';
  END IF;
  IF v_imp.rows_received + jsonb_array_length(p_rows) > v_imp.rows_expected THEN
    RAISE EXCEPTION 'More rows than announced' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.group_stock_import_rows
    (import_id, location_name, part_number, part_name, doc_number, doc_date, qty, value,
     days, warehouse, autopart, qty_available, vgp_group)
  SELECT p_import_id, left(r.l, 200), left(r.n, 100), left(r.nm, 300), left(r.d, 100), r.dd,
         r.q, r.v, r.dz, left(r.m, 200), left(r.a, 50), r.qa, left(r.g, 50)
  FROM jsonb_to_recordset(p_rows) AS r(
    l text, n text, nm text, d text, dd date, q numeric, v numeric, dz integer,
    m text, a text, qa numeric, g text)
  WHERE public.group_stock_norm(r.n) IS NOT NULL AND nullif(trim(r.m), '') IS NOT NULL
    AND r.q IS NOT NULL AND r.v IS NOT NULL AND r.dz IS NOT NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  UPDATE public.group_stock_imports
  SET rows_received = rows_received + jsonb_array_length(p_rows)
  WHERE id = p_import_id;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.group_stock_import_add_rows(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_stock_import_add_rows(uuid, jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. Import: finish (one transaction: dictionary, differences, swap)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.group_stock_import_finish(p_import_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET statement_timeout TO '120s'
AS $$
DECLARE
  v_imp public.group_stock_imports%ROWTYPE;
  v_org uuid;
  v_prev uuid;
  v_latest date;
  v_lots integer;
  v_parts integer;
  v_whs integer;
  v_value numeric;
  v_added integer := NULL;
  v_removed integer := NULL;
  v_out numeric := NULL;
  v_in numeric := NULL;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO v_imp FROM public.group_stock_imports WHERE id = p_import_id;
  IF NOT FOUND OR v_imp.created_by <> auth.uid() THEN
    RAISE EXCEPTION 'Import not found' USING ERRCODE = 'P0002';
  END IF;
  v_org := v_imp.organization_id;
  IF NOT public.has_permission_anywhere(v_org, 'kombo.import') THEN
    RAISE EXCEPTION 'Missing kombo.import permission' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('group_stock:' || v_org::text, 0));
  SELECT * INTO v_imp FROM public.group_stock_imports WHERE id = p_import_id FOR UPDATE;
  IF v_imp.status <> 'staging' THEN
    RAISE EXCEPTION 'Import is not open' USING ERRCODE = '55000';
  END IF;
  IF v_imp.rows_received <> v_imp.rows_expected THEN
    RAISE EXCEPTION 'Import is incomplete (% of % rows)', v_imp.rows_received, v_imp.rows_expected
      USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.group_stock_import_rows WHERE import_id = p_import_id) THEN
    RAISE EXCEPTION 'The file has no stock rows' USING ERRCODE = '22023';
  END IF;

  SELECT max(data_date) INTO v_latest FROM public.group_stock_imports
  WHERE organization_id = v_org AND status = 'done';
  IF v_latest IS NOT NULL AND v_imp.data_date < v_latest THEN
    RAISE EXCEPTION 'A newer import exists (%)', v_latest USING ERRCODE = '55000';
  END IF;
  -- The same file finished by someone else in the meantime
  IF EXISTS (SELECT 1 FROM public.group_stock_imports
             WHERE organization_id = v_org AND file_sha256 = v_imp.file_sha256 AND status = 'done') THEN
    RAISE EXCEPTION 'This file is already imported' USING ERRCODE = '23505';
  END IF;

  SELECT id INTO v_prev FROM public.group_stock_imports
  WHERE organization_id = v_org AND status = 'done'
  ORDER BY data_date DESC, finished_at DESC
  LIMIT 1;

  -- 8a. Warehouse dictionary
  INSERT INTO public.group_stock_warehouses AS w
    (organization_id, name, code, kind, unit_code, dealer_code, location_name,
     first_seen_import_id, last_seen_import_id)
  SELECT v_org, s.warehouse,
         substring(s.warehouse FROM '^Magazyn\s+(\S+)'),
         substring(s.warehouse FROM '\(([^)]*)\)'),
         substring(s.warehouse FROM '\)\s+(\S+)\s+\S+\s*$'),
         substring(s.warehouse FROM '(\S+)\s*$'),
         s.location_name, p_import_id, p_import_id
  FROM (
    SELECT trim(warehouse) AS warehouse, max(location_name) AS location_name
    FROM public.group_stock_import_rows WHERE import_id = p_import_id
    GROUP BY trim(warehouse)
  ) s
  ON CONFLICT (organization_id, name) DO UPDATE
  SET last_seen_import_id = EXCLUDED.last_seen_import_id,
      location_name = coalesce(EXCLUDED.location_name, w.location_name),
      updated_at = now();

  -- 8b. New lots, one per warehouse + part + document
  CREATE TEMP TABLE _gs_new ON COMMIT DROP AS
  SELECT w.id AS warehouse_id,
         public.group_stock_norm(r.part_number) AS part_number_norm,
         min(trim(r.part_number)) AS part_number,
         max(r.part_name) AS part_name,
         coalesce(trim(r.doc_number), '') AS doc_number,
         r.doc_date,
         sum(r.qty) AS qty,
         sum(r.value) AS value,
         max(r.days) AS days,
         max(r.autopart) AS autopart,
         max(r.vgp_group) AS vgp_group,
         max(r.qty_available) AS qty_available
  FROM public.group_stock_import_rows r
  JOIN public.group_stock_warehouses w
    ON w.organization_id = v_org AND w.name = trim(r.warehouse)
  WHERE r.import_id = p_import_id
  GROUP BY w.id, public.group_stock_norm(r.part_number), coalesce(trim(r.doc_number), ''), r.doc_date;

  CREATE INDEX ON _gs_new (warehouse_id, part_number_norm, doc_number);

  -- 8c. Differences against the previous import
  IF v_prev IS NOT NULL THEN
    CREATE TEMP TABLE _gs_diff ON COMMIT DROP AS
    SELECT coalesce(n.warehouse_id, o.warehouse_id) AS warehouse_id,
           coalesce(n.part_number_norm, o.part_number_norm) AS part_number_norm,
           coalesce(n.doc_number, o.doc_number) AS doc_number,
           coalesce(o.qty, 0) AS old_qty,
           coalesce(o.value, 0) AS old_value,
           coalesce(n.qty, 0) AS new_qty,
           o.id IS NULL AS is_new,
           n.warehouse_id IS NULL AS is_gone
    FROM _gs_new n
    FULL JOIN (SELECT * FROM public.group_stock_lots WHERE organization_id = v_org) o
      ON o.warehouse_id = n.warehouse_id
     AND o.part_number_norm = n.part_number_norm
     AND o.doc_number = n.doc_number
     AND o.doc_date IS NOT DISTINCT FROM n.doc_date;

    INSERT INTO public.group_stock_movements
      (organization_id, import_id, previous_import_id, data_date, warehouse_id,
       part_number_norm, qty_out, value_out, qty_in, in_kinds)
    SELECT v_org, p_import_id, v_prev, v_imp.data_date, d.warehouse_id, d.part_number_norm,
           sum(greatest(d.old_qty - d.new_qty, 0)),
           round(sum(CASE WHEN d.old_qty > 0
                          THEN d.old_value * greatest(d.old_qty - d.new_qty, 0) / d.old_qty
                          ELSE 0 END), 2),
           sum(greatest(d.new_qty - d.old_qty, 0)),
           coalesce(array_agg(DISTINCT nullif(substring(d.doc_number FROM '^([A-Za-z]+\+?)'), ''))
                    FILTER (WHERE d.new_qty > d.old_qty
                              AND substring(d.doc_number FROM '^([A-Za-z]+\+?)') IS NOT NULL),
                    '{}')
    FROM _gs_diff d
    GROUP BY d.warehouse_id, d.part_number_norm
    HAVING sum(greatest(d.old_qty - d.new_qty, 0)) > 0
        OR sum(greatest(d.new_qty - d.old_qty, 0)) > 0;

    SELECT count(*) FILTER (WHERE is_new), count(*) FILTER (WHERE is_gone),
           sum(greatest(old_qty - new_qty, 0)), sum(greatest(new_qty - old_qty, 0))
    INTO v_added, v_removed, v_out, v_in
    FROM _gs_diff;
  END IF;

  -- 8d. Swap the current lots and totals
  CREATE TEMP TABLE _gs_first ON COMMIT DROP AS
  SELECT warehouse_id, part_number_norm, doc_number, doc_date, first_import_id
  FROM public.group_stock_lots WHERE organization_id = v_org;

  DELETE FROM public.group_stock_lots WHERE organization_id = v_org;
  DELETE FROM public.group_stock_part_warehouse WHERE organization_id = v_org;

  INSERT INTO public.group_stock_lots
    (organization_id, warehouse_id, part_number_norm, part_number, part_name, doc_number,
     doc_date, qty, value, days, autopart, vgp_group, first_import_id, import_id)
  SELECT v_org, n.warehouse_id, n.part_number_norm, n.part_number, n.part_name, n.doc_number,
         n.doc_date, n.qty, n.value, n.days, n.autopart, n.vgp_group,
         coalesce(f.first_import_id, p_import_id), p_import_id
  FROM _gs_new n
  LEFT JOIN _gs_first f
    ON f.warehouse_id = n.warehouse_id AND f.part_number_norm = n.part_number_norm
   AND f.doc_number = n.doc_number AND f.doc_date IS NOT DISTINCT FROM n.doc_date;

  INSERT INTO public.group_stock_part_warehouse
    (organization_id, warehouse_id, part_number_norm, qty_available, qty_total, value_total,
     oldest_days, lots, import_id)
  SELECT v_org, warehouse_id, part_number_norm, max(qty_available), sum(qty), sum(value),
         max(days), count(*), p_import_id
  FROM _gs_new
  GROUP BY warehouse_id, part_number_norm;

  SELECT count(*), count(DISTINCT part_number_norm), count(DISTINCT warehouse_id), coalesce(sum(value), 0)
  INTO v_lots, v_parts, v_whs, v_value
  FROM _gs_new;

  DELETE FROM public.group_stock_import_rows WHERE import_id = p_import_id;

  UPDATE public.group_stock_imports
  SET status = 'done', finished_at = now(), previous_import_id = v_prev,
      lots_count = v_lots, parts_count = v_parts, warehouses_count = v_whs, total_value = v_value,
      lots_added = v_added, lots_removed = v_removed, qty_out = v_out, qty_in = v_in
  WHERE id = p_import_id;

  RETURN jsonb_build_object(
    'status', 'done', 'import_id', p_import_id, 'data_date', v_imp.data_date,
    'previous_import_id', v_prev, 'lots', v_lots, 'parts', v_parts, 'warehouses', v_whs,
    'total_value', v_value, 'lots_added', v_added, 'lots_removed', v_removed,
    'qty_out', v_out, 'qty_in', v_in);
END;
$$;

REVOKE ALL ON FUNCTION public.group_stock_import_finish(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_stock_import_finish(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 9. Import: abort (the person's own open import)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.group_stock_import_abort(p_import_id uuid, p_error text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  UPDATE public.group_stock_imports
  SET status = 'failed', error = left(coalesce(p_error, 'aborted'), 500), finished_at = now()
  WHERE id = p_import_id AND created_by = auth.uid() AND status = 'staging';
  DELETE FROM public.group_stock_import_rows WHERE import_id = p_import_id
    AND EXISTS (SELECT 1 FROM public.group_stock_imports i
                WHERE i.id = p_import_id AND i.created_by = auth.uid() AND i.status = 'failed');
END;
$$;

REVOKE ALL ON FUNCTION public.group_stock_import_abort(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_stock_import_abort(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 10. Search: where do these parts lie in the group?
--     Returns one entry per distinct normalized number, in input order.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.group_stock_search(
  p_organization_id uuid,
  p_numbers text[]
)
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
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.has_permission_anywhere(p_organization_id, 'kombo.read') THEN
    RAISE EXCEPTION 'Missing kombo.read permission' USING ERRCODE = '42501';
  END IF;
  IF coalesce(array_length(p_numbers, 1), 0) > 1000 THEN
    RAISE EXCEPTION 'Search at most 1000 numbers at a time' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_set FROM public.group_stock_settings WHERE organization_id = p_organization_id;
  IF NOT FOUND THEN
    v_set.reject_min_days := 270;
    v_set.reject_min_value := 300;
    v_set.value_basis := 'lot';
    v_set.warn_days := 180;
    v_set.stale_after_days := 3;
    v_set.skip_unavailable := true;
    v_set.count_days_to_today := true;
  END IF;

  SELECT * INTO v_import FROM public.group_stock_imports
  WHERE organization_id = p_organization_id AND status = 'done'
  ORDER BY data_date DESC, finished_at DESC LIMIT 1;
  IF FOUND AND v_set.count_days_to_today THEN
    v_extra := greatest(current_date - v_import.data_date, 0);
  END IF;

  WITH input AS (
    SELECT DISTINCT ON (public.group_stock_norm(n)) public.group_stock_norm(n) AS norm, ord
    FROM unnest(p_numbers) WITH ORDINALITY AS u(n, ord)
    WHERE public.group_stock_norm(n) IS NOT NULL
    ORDER BY public.group_stock_norm(n), ord
  ),
  lots AS (
    SELECT l.part_number_norm, l.part_number, l.part_name, l.doc_number, l.doc_date, l.qty,
           l.value, l.days + v_extra AS days, w.id AS warehouse_id, w.name AS warehouse_name,
           w.code AS warehouse_code, w.kind AS warehouse_kind, w.location_name, w.party_id,
           w.is_own, pw.qty_available, pw.value_total,
           (NOT w.is_own
            AND l.days + v_extra >= v_set.reject_min_days
            AND CASE WHEN v_set.value_basis = 'part_warehouse' THEN pw.value_total
                     ELSE l.value END >= v_set.reject_min_value) AS blocks
    FROM public.group_stock_lots l
    JOIN input i ON i.norm = l.part_number_norm
    JOIN public.group_stock_warehouses w ON w.id = l.warehouse_id AND w.included
    LEFT JOIN public.group_stock_part_warehouse pw
      ON pw.organization_id = l.organization_id AND pw.part_number_norm = l.part_number_norm
     AND pw.warehouse_id = l.warehouse_id
    WHERE l.organization_id = p_organization_id
  )
  SELECT jsonb_build_object(
    'import', CASE WHEN v_import.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_import.id, 'data_date', v_import.data_date, 'finished_at', v_import.finished_at,
      'file_name', v_import.file_name,
      'stale', current_date - v_import.data_date > v_set.stale_after_days) END,
    'rule', jsonb_build_object(
      'reject_min_days', v_set.reject_min_days, 'reject_min_value', v_set.reject_min_value,
      'value_basis', v_set.value_basis, 'warn_days', v_set.warn_days,
      'skip_unavailable', v_set.skip_unavailable, 'days_added', v_extra),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'number', i.norm,
        'part_number', (SELECT min(x.part_number) FROM lots x WHERE x.part_number_norm = i.norm),
        'part_name', (SELECT max(x.part_name) FROM lots x WHERE x.part_number_norm = i.norm),
        'rejects', coalesce((SELECT bool_or(x.blocks) FROM lots x WHERE x.part_number_norm = i.norm), false),
        'own_qty', coalesce((SELECT sum(x.qty) FROM lots x
                             WHERE x.part_number_norm = i.norm AND x.is_own), 0),
        'group_qty', coalesce((SELECT sum(x.qty) FROM lots x
                               WHERE x.part_number_norm = i.norm AND NOT x.is_own), 0),
        'max_days', (SELECT max(x.days) FROM lots x
                     WHERE x.part_number_norm = i.norm AND NOT x.is_own),
        'lots', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'warehouse_id', x.warehouse_id, 'warehouse', x.warehouse_name,
            'warehouse_code', x.warehouse_code, 'warehouse_kind', x.warehouse_kind,
            'location', x.location_name, 'party_id', x.party_id, 'is_own', x.is_own,
            'doc_number', x.doc_number, 'doc_date', x.doc_date, 'qty', x.qty,
            'value', x.value, 'days', x.days, 'qty_available', x.qty_available,
            'blocks', x.blocks)
            ORDER BY x.is_own, x.days DESC, x.value DESC)
          FROM lots x WHERE x.part_number_norm = i.norm), '[]'::jsonb)
      ) ORDER BY i.ord)
      FROM input i), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.group_stock_search(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_stock_search(uuid, text[]) TO authenticated;

-- ---------------------------------------------------------------------------
-- 11. Settings and warehouse dictionary (kombo.manage)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.group_stock_settings_upsert(
  p_organization_id uuid,
  p_settings jsonb
)
RETURNS public.group_stock_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_row public.group_stock_settings%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.has_permission_anywhere(p_organization_id, 'kombo.manage') THEN
    RAISE EXCEPTION 'Missing kombo.manage permission' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_settings) <> 'object' THEN
    RAISE EXCEPTION 'Settings must be an object' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.group_stock_settings (organization_id, updated_by)
  VALUES (p_organization_id, auth.uid())
  ON CONFLICT (organization_id) DO NOTHING;

  UPDATE public.group_stock_settings s SET
    reject_min_days     = coalesce((p_settings->>'reject_min_days')::integer, s.reject_min_days),
    reject_min_value    = coalesce((p_settings->>'reject_min_value')::numeric, s.reject_min_value),
    value_basis         = coalesce(p_settings->>'value_basis', s.value_basis),
    warn_days           = coalesce((p_settings->>'warn_days')::integer, s.warn_days),
    stale_after_days    = coalesce((p_settings->>'stale_after_days')::integer, s.stale_after_days),
    skip_unavailable    = coalesce((p_settings->>'skip_unavailable')::boolean, s.skip_unavailable),
    count_days_to_today = coalesce((p_settings->>'count_days_to_today')::boolean, s.count_days_to_today),
    updated_at = now(),
    updated_by = auth.uid()
  WHERE s.organization_id = p_organization_id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.group_stock_settings_upsert(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_stock_settings_upsert(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.group_stock_warehouse_update(
  p_warehouse_id uuid,
  p_changes jsonb
)
RETURNS public.group_stock_warehouses
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_row public.group_stock_warehouses%ROWTYPE;
  v_party uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO v_row FROM public.group_stock_warehouses WHERE id = p_warehouse_id FOR UPDATE;
  IF NOT FOUND OR NOT public.has_permission_anywhere(v_row.organization_id, 'kombo.read') THEN
    RAISE EXCEPTION 'Warehouse not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.has_permission_anywhere(v_row.organization_id, 'kombo.manage') THEN
    RAISE EXCEPTION 'Missing kombo.manage permission' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_changes) <> 'object' THEN
    RAISE EXCEPTION 'Changes must be an object' USING ERRCODE = '22023';
  END IF;

  IF p_changes ? 'party_id' THEN
    v_party := nullif(p_changes->>'party_id', '')::uuid;
    IF v_party IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.crm_parties p
      WHERE p.id = v_party AND p.organization_id = v_row.organization_id AND p.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Counterparty not found' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    v_party := v_row.party_id;
  END IF;

  UPDATE public.group_stock_warehouses SET
    party_id   = v_party,
    is_own     = coalesce((p_changes->>'is_own')::boolean, is_own),
    included   = coalesce((p_changes->>'included')::boolean, included),
    updated_at = now()
  WHERE id = p_warehouse_id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.group_stock_warehouse_update(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_stock_warehouse_update(uuid, jsonb) TO authenticated;
