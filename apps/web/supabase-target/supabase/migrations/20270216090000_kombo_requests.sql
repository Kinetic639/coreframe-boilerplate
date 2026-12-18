-- Kombo, stage 4: requests to group branches.
--
-- A request asks one branch to transfer parts to us. It is written when the
-- person opens the e-mail (mailto) from the Kombo screen, so there is a trace
-- of who asked whom, when and for what. Its status is moved by hand: sent,
-- confirmed, in transit, received, rejected or cancelled. A sent request past
-- its reminder date shows as "no answer" on the screen.
--
-- Writes go through SECURITY DEFINER functions that check kombo.import;
-- reading needs kombo.read.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.group_stock_requests (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- PR/26/0001, numbered per organization and year
  number            text NOT NULL,
  party_id          uuid REFERENCES public.crm_parties(id) ON DELETE SET NULL,
  -- The branch as the NDC file names it, kept if the party goes away
  location_name     text NOT NULL CHECK (char_length(btrim(location_name)) BETWEEN 1 AND 200),
  party_contact_id  uuid REFERENCES public.crm_party_contacts(id) ON DELETE SET NULL,
  to_emails         text[] NOT NULL DEFAULT '{}' CHECK (cardinality(to_emails) <= 10),
  subject           text CHECK (subject IS NULL OR char_length(subject) <= 300),
  -- Our order number (ZW) the parts are for
  order_ref         text CHECK (order_ref IS NULL OR char_length(order_ref) <= 100),
  status            text NOT NULL DEFAULT 'sent'
                    CHECK (status IN ('sent', 'confirmed', 'in_transit', 'received', 'rejected', 'cancelled')),
  remind_on         date,
  note              text CHECK (note IS NULL OR char_length(note) <= 500),
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  status_changed_by uuid,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, number)
);
CREATE INDEX IF NOT EXISTS group_stock_requests_org_idx
  ON public.group_stock_requests (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS group_stock_requests_party_idx
  ON public.group_stock_requests (party_id);

CREATE TABLE IF NOT EXISTS public.group_stock_request_lines (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id        uuid NOT NULL REFERENCES public.group_stock_requests(id) ON DELETE CASCADE,
  organization_id   uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  position          integer NOT NULL CHECK (position >= 1),
  part_number       text NOT NULL CHECK (char_length(btrim(part_number)) BETWEEN 1 AND 100),
  part_number_norm  text NOT NULL,
  part_name         text CHECK (part_name IS NULL OR char_length(part_name) <= 300),
  qty               numeric NOT NULL CHECK (qty > 0 AND qty <= 100000),
  warehouse_id      uuid REFERENCES public.group_stock_warehouses(id) ON DELETE SET NULL,
  warehouse_name    text CHECK (warehouse_name IS NULL OR char_length(warehouse_name) <= 300),
  doc_number        text CHECK (doc_number IS NULL OR char_length(doc_number) <= 100),
  doc_date          date,
  days              integer,
  value             numeric,
  blocks            boolean NOT NULL DEFAULT false,
  UNIQUE (request_id, position)
);
CREATE INDEX IF NOT EXISTS group_stock_request_lines_part_idx
  ON public.group_stock_request_lines (organization_id, part_number_norm);

ALTER TABLE public.group_stock_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_stock_request_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.group_stock_requests, public.group_stock_request_lines FROM anon, authenticated;
GRANT SELECT ON public.group_stock_requests, public.group_stock_request_lines TO authenticated;

DROP POLICY IF EXISTS group_stock_requests_select ON public.group_stock_requests;
CREATE POLICY group_stock_requests_select ON public.group_stock_requests
  FOR SELECT TO authenticated
  USING (public.has_permission_anywhere(organization_id, 'kombo.read'));

DROP POLICY IF EXISTS group_stock_request_lines_select ON public.group_stock_request_lines;
CREATE POLICY group_stock_request_lines_select ON public.group_stock_request_lines
  FOR SELECT TO authenticated
  USING (public.has_permission_anywhere(organization_id, 'kombo.read'));

SELECT audit.enable_tracking('public.group_stock_requests'::regclass);
SELECT audit.enable_tracking('public.group_stock_request_lines'::regclass);

DROP TRIGGER IF EXISTS group_stock_requests_updated_at ON public.group_stock_requests;
CREATE TRIGGER group_stock_requests_updated_at
  BEFORE UPDATE ON public.group_stock_requests
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- 2. Create requests
-- ---------------------------------------------------------------------------
-- p_requests: [{ "party_id": uuid|null, "location": "...", "party_contact_id": uuid|null,
--                "to": ["a@b.pl"], "subject": "...", "order_ref": "ZW/..."|null,
--                "remind_days": 2|null,
--                "lines": [{ "part_number": "...", "part_name": "...", "qty": 1,
--                            "warehouse_id": uuid|null, "warehouse": "...", "doc_number": "...",
--                            "doc_date": "2026-01-01"|null, "days": 300, "value": 400.5,
--                            "blocks": true }] }]
-- Returns [{ id, number, location }] in the order given.

CREATE OR REPLACE FUNCTION public.group_stock_request_create(
  p_organization_id uuid,
  p_requests jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_req jsonb;
  v_line jsonb;
  v_id uuid;
  v_number text;
  v_prefix text := 'PR/' || to_char(current_date, 'YY') || '/';
  v_next integer;
  v_party uuid;
  v_contact uuid;
  v_warehouse uuid;
  v_pos integer;
  v_out jsonb := '[]'::jsonb;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.has_permission_anywhere(p_organization_id, 'kombo.import') THEN
    RAISE EXCEPTION 'Missing kombo.import permission' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_requests) <> 'array' OR jsonb_array_length(p_requests) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Give 1 to 50 requests' USING ERRCODE = '22023';
  END IF;

  -- One numbering per organization: no two requests get the same number.
  PERFORM pg_advisory_xact_lock(hashtextextended('group_stock_requests:' || p_organization_id::text, 0));
  SELECT coalesce(max(substring(number FROM '(\d+)$')::integer), 0) INTO v_next
  FROM public.group_stock_requests
  WHERE organization_id = p_organization_id AND number LIKE v_prefix || '%';

  FOR v_req IN SELECT * FROM jsonb_array_elements(p_requests) LOOP
    IF jsonb_typeof(v_req -> 'lines') <> 'array'
       OR jsonb_array_length(v_req -> 'lines') NOT BETWEEN 1 AND 200 THEN
      RAISE EXCEPTION 'A request needs 1 to 200 lines' USING ERRCODE = '22023';
    END IF;

    -- Only parties and contacts of this organization's group branches
    v_party := nullif(v_req ->> 'party_id', '')::uuid;
    IF v_party IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.group_stock_branches b
      WHERE b.party_id = v_party AND b.organization_id = p_organization_id
    ) AND NOT EXISTS (
      SELECT 1 FROM public.group_stock_warehouses w
      WHERE w.party_id = v_party AND w.organization_id = p_organization_id
    ) THEN
      RAISE EXCEPTION 'Not a group branch' USING ERRCODE = 'P0002';
    END IF;
    v_contact := nullif(v_req ->> 'party_contact_id', '')::uuid;
    IF v_contact IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.crm_party_contacts l
      WHERE l.id = v_contact AND l.organization_id = p_organization_id
        AND l.party_id = v_party AND l.deleted_at IS NULL
    ) THEN
      v_contact := NULL;
    END IF;

    v_next := v_next + 1;
    v_number := v_prefix || lpad(v_next::text, 4, '0');

    INSERT INTO public.group_stock_requests (
      organization_id, number, party_id, location_name, party_contact_id, to_emails,
      subject, order_ref, remind_on, status_changed_by, created_by
    ) VALUES (
      p_organization_id, v_number, v_party,
      btrim(left(coalesce(v_req ->> 'location', ''), 200)),
      v_contact,
      coalesce((SELECT array_agg(btrim(e)) FROM jsonb_array_elements_text(
                 coalesce(v_req -> 'to', '[]'::jsonb)) e WHERE btrim(e) <> ''), '{}'),
      nullif(btrim(left(v_req ->> 'subject', 300)), ''),
      nullif(btrim(left(v_req ->> 'order_ref', 100)), ''),
      CASE WHEN (v_req ->> 'remind_days') IS NULL THEN NULL
           ELSE current_date + least(greatest((v_req ->> 'remind_days')::integer, 1), 60) END,
      v_user, v_user
    ) RETURNING id INTO v_id;

    v_pos := 0;
    FOR v_line IN SELECT * FROM jsonb_array_elements(v_req -> 'lines') LOOP
      v_pos := v_pos + 1;
      v_warehouse := nullif(v_line ->> 'warehouse_id', '')::uuid;
      IF v_warehouse IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.group_stock_warehouses w
        WHERE w.id = v_warehouse AND w.organization_id = p_organization_id
      ) THEN
        v_warehouse := NULL;
      END IF;
      INSERT INTO public.group_stock_request_lines (
        request_id, organization_id, position, part_number, part_number_norm, part_name, qty,
        warehouse_id, warehouse_name, doc_number, doc_date, days, value, blocks
      ) VALUES (
        v_id, p_organization_id, v_pos,
        btrim(left(v_line ->> 'part_number', 100)),
        coalesce(public.group_stock_norm(v_line ->> 'part_number'), ''),
        nullif(btrim(left(v_line ->> 'part_name', 300)), ''),
        coalesce((v_line ->> 'qty')::numeric, 1),
        v_warehouse,
        nullif(btrim(left(v_line ->> 'warehouse', 300)), ''),
        nullif(btrim(left(v_line ->> 'doc_number', 100)), ''),
        nullif(v_line ->> 'doc_date', '')::date,
        (v_line ->> 'days')::integer,
        (v_line ->> 'value')::numeric,
        coalesce((v_line ->> 'blocks')::boolean, false)
      );
    END LOOP;

    -- The contact was just used
    IF v_contact IS NOT NULL THEN
      INSERT INTO public.group_stock_contact_checks AS c
        (party_contact_id, organization_id, last_used_at)
      VALUES (v_contact, p_organization_id, now())
      ON CONFLICT (party_contact_id)
      DO UPDATE SET last_used_at = now(), updated_at = now();
    END IF;

    v_out := v_out || jsonb_build_object(
      'id', v_id, 'number', v_number, 'location', v_req ->> 'location');
  END LOOP;

  RETURN v_out;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Move a request's status
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.group_stock_request_set_status(
  p_organization_id uuid,
  p_request_id uuid,
  p_status text,
  p_note text DEFAULT NULL,
  p_remind_on date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_row public.group_stock_requests%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.has_permission_anywhere(p_organization_id, 'kombo.import') THEN
    RAISE EXCEPTION 'Missing kombo.import permission' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('sent', 'confirmed', 'in_transit', 'received', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'Unknown status' USING ERRCODE = '22023';
  END IF;

  UPDATE public.group_stock_requests r
     SET status = p_status,
         note = CASE WHEN p_note IS NULL THEN r.note ELSE nullif(btrim(left(p_note, 500)), '') END,
         remind_on = CASE WHEN p_status IN ('received', 'rejected', 'cancelled') THEN NULL
                          ELSE coalesce(p_remind_on, r.remind_on) END,
         status_changed_at = CASE WHEN r.status = p_status THEN r.status_changed_at ELSE now() END,
         status_changed_by = CASE WHEN r.status = p_status THEN r.status_changed_by ELSE v_user END
   WHERE r.id = p_request_id AND r.organization_id = p_organization_id
  RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.group_stock_request_create(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.group_stock_request_set_status(uuid, uuid, text, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_stock_request_create(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.group_stock_request_set_status(uuid, uuid, text, text, date) TO authenticated;
