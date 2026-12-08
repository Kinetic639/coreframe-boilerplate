# CRM — codzienne sprawdzanie statusu VAT dostawców

Endpoint `POST /api/cron/crm-vat-status` sprawdza na Białej liście VAT (usługa statusu `api2`, limit 50 000 zapytań dziennie, osobny od 100 wyszukiwań) status VAT aktywnych dostawców z polskim NIP. W jednym wywołaniu sprawdza do 40 dostawców, najpierw tych, których nie sprawdzano najdłużej, i każdego ponownie po 7 dniach. Wynik trafia do `crm_parties.vat_status` i `vat_status_checked_at`.

**Nic nie działa samo**, dopóki nie wykonasz kroków poniżej.

## Krok 1 — sekret w Vercel

Ten sam `CRON_SECRET`, co dla powiadomień (`docs/NOTIFICATIONS_CRON_SETUP.md`, krok 1). Jeśli go jeszcze nie ma: wygeneruj losowy sekret (min. 32 znaki, np. `openssl rand -hex 32`), dodaj w Vercel jako `CRON_SECRET` (Production) i zrób redeploy. Potrzebny jest też `SUPABASE_SERVICE_ROLE_KEY`.

## Krok 2 — SQL Editor (Supabase, projekt produkcyjny)

Jeśli sekret i adres aplikacji są już w Vault (krok 2 z powiadomień), pomiń dwa `vault.create_secret`.

```sql
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

SELECT vault.create_secret('<<TEN SAM SEKRET CO CRON_SECRET W VERCEL>>', 'notifications_cron_secret')
WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'notifications_cron_secret');
SELECT vault.create_secret('<<https://ADRES-PRODUKCYJNY-AMBRY>>', 'notifications_app_url')
WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'notifications_app_url');

-- Codziennie o 04:20 UTC
SELECT cron.schedule('crm-vat-status', '20 4 * * *', $job$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'notifications_app_url')
           || '/api/cron/crm-vat-status',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets
                                     WHERE name = 'notifications_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000);
$job$);
```

## Krok 3 — sprawdzenie

```sql
SELECT status, return_message, start_time
FROM cron.job_run_details
WHERE jobid = (SELECT jobid FROM cron.job WHERE jobname = 'crm-vat-status')
ORDER BY start_time DESC LIMIT 5;

SELECT display_name, vat_status, vat_status_checked_at
FROM crm_parties WHERE vat_status_checked_at IS NOT NULL
ORDER BY vat_status_checked_at DESC LIMIT 20;
```

Wyłączenie: `SELECT cron.unschedule('crm-vat-status');`
