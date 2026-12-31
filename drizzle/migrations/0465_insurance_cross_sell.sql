-- Insurance cross-sell (flag insuranceLeads): the client an insurance lead was
-- opened for, so converting it goes back to that client and never makes a second one.
ALTER TABLE leads ADD COLUMN IF NOT EXISTS client_investor_id uuid;

CREATE INDEX IF NOT EXISTS leads_client_investor_idx ON leads (tenant_id, client_investor_id)
  WHERE client_investor_id IS NOT NULL;
