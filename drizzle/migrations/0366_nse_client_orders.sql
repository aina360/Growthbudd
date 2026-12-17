-- NSE orders placed by the client themself, from the client login (/client).
-- The firm switches it on (off by default), picks what clients may place and
-- the largest amount; each such order is execution-only (no EUIN, the
-- client's declaration) and records which signed-in client placed it.
-- Additive and idempotent.

ALTER TABLE client_portal_settings ADD COLUMN IF NOT EXISTS nse_orders boolean NOT NULL DEFAULT false;
ALTER TABLE client_portal_settings ADD COLUMN IF NOT EXISTS nse_kinds text[] NOT NULL DEFAULT ARRAY['purchase', 'xsip', 'redemption'];
ALTER TABLE client_portal_settings ADD COLUMN IF NOT EXISTS nse_max_amount numeric(18,2) NOT NULL DEFAULT 500000;

-- placed_via: null = staff (placed_by), 'client_login' = the client.
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS placed_via text;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS placed_by_client uuid REFERENCES investors(id) ON DELETE SET NULL;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS execution_only boolean NOT NULL DEFAULT false;
