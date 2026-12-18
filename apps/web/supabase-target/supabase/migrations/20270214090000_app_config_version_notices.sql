-- ============================================================================
-- Version notices: switches in the Admin Panel (Site Settings)
-- ============================================================================
-- After a deployment the app tells users about it: a request to reload when a
-- newer version is out while the tab is open, and a note after the update with
-- a link to "What's new". A platform admin can turn each of them off for all
-- users. Both default to on, so nothing changes until an admin turns them off.
--
-- app_config is the one-row platform settings table (id = 1); only the
-- service role reads and writes it.
-- ============================================================================

ALTER TABLE IF EXISTS public.app_config
  ADD COLUMN IF NOT EXISTS version_update_prompt_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS version_whats_new_enabled boolean NOT NULL DEFAULT true;
