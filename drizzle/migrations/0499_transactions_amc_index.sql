-- The Transactions page's AMC filter read every transaction of the firm on each
-- open to list its fund houses. With the names in an index it takes one step per
-- name (loadAmcNames, src/lib/transactions/page-figures.ts).
--
-- CONCURRENTLY cannot run inside a transaction block, so this file opts out of
-- the runner's. Every statement is safe to run again.
--
-- migrate:no-transaction

-- An interrupted CONCURRENTLY build leaves an INVALID index that IF NOT EXISTS
-- would then skip for ever.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'transactions_tenant_amc_idx' AND NOT i.indisvalid
  ) THEN
    EXECUTE 'DROP INDEX public.transactions_tenant_amc_idx';
  END IF;
END $$;

CREATE INDEX CONCURRENTLY IF NOT EXISTS transactions_tenant_amc_idx
  ON transactions (tenant_id, amc_name);
