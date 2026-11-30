-- Domyślny kontrahent (z CRM) dla PZ z szybkiego importu SVWMS.
-- Każdy PZ wymaga kontrahenta z CRM; przy imporcie z matchera SVWMS
-- dostawca jest zawsze ten sam, więc organizacja ustawia go raz.
alter table public.inventory_settings
  add column if not exists svwms_default_counterparty_id uuid
    references public.crm_parties(id) on delete set null;

comment on column public.inventory_settings.svwms_default_counterparty_id is
  'CRM party used as the sender (supplier) of a PZ created from the SVWMS matcher import.';
