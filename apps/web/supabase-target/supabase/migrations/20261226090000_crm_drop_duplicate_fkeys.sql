-- =============================================================================
-- CRM: usunięcie zdublowanych kluczy obcych.
--
-- Etap 1 (20261221090000) dodał klucze złożone (organization_id, party_id)
-- i (organization_id, contact_id), ale stare klucze po samym party_id
-- i contact_id zostały. Dwa klucze między tymi samymi tabelami sprawiają, że
-- PostgREST nie wie, którym połączyć tabele w zapytaniu z osadzeniem
-- („Could not embed because more than one relationship was found”).
-- Przez to nie działała lista kontrahentów i inne odczyty z rolami, osobami
-- i adresami kontrahenta.
--
-- Wszystkie kolumny są NOT NULL, więc klucze złożone pilnują tego samego
-- (i jeszcze zgodności organizacji). Stare klucze można usunąć.
-- =============================================================================

ALTER TABLE public.crm_party_roles
  DROP CONSTRAINT IF EXISTS crm_party_roles_party_id_fkey;

ALTER TABLE public.crm_party_contacts
  DROP CONSTRAINT IF EXISTS crm_party_contacts_party_id_fkey;

ALTER TABLE public.crm_party_contacts
  DROP CONSTRAINT IF EXISTS crm_party_contacts_contact_id_fkey;

ALTER TABLE public.crm_party_addresses
  DROP CONSTRAINT IF EXISTS crm_party_addresses_party_id_fkey;

ALTER TABLE public.warehouse_item_suppliers
  DROP CONSTRAINT IF EXISTS warehouse_item_suppliers_party_id_fkey;

-- PostgREST od razu przeładowuje schemat.
NOTIFY pgrst, 'reload schema';
