-- The mobile app's live sync (GET /api/mobile/sync, lib/mobile/sync.ts) asks,
-- every few seconds while the app is open, which kinds of record changed in the
-- firm in the last three minutes. The change log had no index that starts with
-- (tenant_id, at), so that question read a firm's whole log. With this one it is
-- an index-only range of a few rows.
--
-- CONCURRENTLY so the build never blocks a write to the live log; that cannot
-- run inside a transaction, so this file opts out. Every statement can be re-run.
--
-- migrate:no-transaction

-- An interrupted build leaves an INVALID index that IF NOT EXISTS would skip.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_index i ON i.indexrelid = c.oid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'audit_sync_idx' AND NOT i.indisvalid
  ) THEN
    EXECUTE 'DROP INDEX IF EXISTS public.audit_sync_idx';
  END IF;
END $$;

CREATE INDEX CONCURRENTLY IF NOT EXISTS audit_sync_idx
  ON audit_log (tenant_id, at, entity_type);
