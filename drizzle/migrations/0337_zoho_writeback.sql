-- Zoho write-back (We Care Freedom Wealth, 2026-12-10): while the firm moves
-- from Zoho CRM to Aina, every entry made in Aina is copied to the SAME record
-- in the firm's own Zoho modules (lib/integrations/zoho/writeback).
--
--  zoho_sync_state.writeback   the firm's switch, start date, modules and the
--                              per-module cursors ("<updatedAt ISO>|<row id>")
--  zoho_sync_links.attempts    failed pushes, for the retry back-off
--  zoho_sync_links.meta        what a push needs to remember (the Zoho subform
--                              row of a SIP rejection, the last payload sent)
--
-- Both tables already exist with RLS (0114), so these are plain additive
-- column adds — no new policy needed.
ALTER TABLE zoho_sync_state
  ADD COLUMN IF NOT EXISTS writeback jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE zoho_sync_links
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS meta jsonb;
