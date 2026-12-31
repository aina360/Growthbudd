-- Quotes from insurers on an insurance opportunity (2026-12-30, We Care): what
-- was asked (insurance_rfqs, one per opportunity) and each insurer's answer
-- (insurance_rfq_quotes). The quotes then fill the opportunity's own
-- "Quotation prepared" step, so nothing is keyed twice.
--
-- A per-firm switch (feature flag insuranceRfq); on here for We Care alone.

CREATE TABLE IF NOT EXISTS insurance_rfqs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  opportunity_id uuid NOT NULL REFERENCES client_opportunities(id) ON DELETE CASCADE,
  rfq_no text NOT NULL,
  policy_type text NOT NULL,
  nature text NOT NULL DEFAULT 'new',
  sum_insured numeric(18,2),
  -- What this policy type asks for (src/lib/insurance/rfq/core.ts).
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  covers text[] NOT NULL DEFAULT '{}',
  notes text,
  reply_by date,
  -- When the comparison last went to the client.
  shared_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_rfqs_nature CHECK (nature IN ('new', 'renewal', 'port'))
);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_rfqs_opportunity_unique ON insurance_rfqs (tenant_id, opportunity_id);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_rfqs_no_unique ON insurance_rfqs (tenant_id, rfq_no);

CREATE TABLE IF NOT EXISTS insurance_rfq_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  rfq_id uuid NOT NULL REFERENCES insurance_rfqs(id) ON DELETE CASCADE,
  insurer text NOT NULL,
  email text,
  status text NOT NULL DEFAULT 'awaited',
  -- First asked: the clock for the insurer's turnaround. Null = not asked yet.
  asked_at timestamptz,
  asked_by_mail boolean NOT NULL DEFAULT false,
  replied_at timestamptz,
  plan text,
  sum_insured numeric(18,2),
  net_premium numeric(16,2),
  gst numeric(16,2),
  -- What the client pays.
  premium numeric(16,2),
  covers text[] NOT NULL DEFAULT '{}',
  notes text,
  decline_reason text,
  recommended boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_rfq_quotes_status CHECK (status IN ('awaited', 'quoted', 'declined'))
);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_rfq_quotes_insurer_unique ON insurance_rfq_quotes (tenant_id, rfq_id, lower(insurer));

ALTER TABLE insurance_rfqs ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_rfqs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_rfqs;
CREATE POLICY tenant_isolation ON insurance_rfqs
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE insurance_rfq_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_rfq_quotes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_rfq_quotes;
CREATE POLICY tenant_isolation ON insurance_rfq_quotes
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

UPDATE subscriptions
   SET feature_flags_override = COALESCE(feature_flags_override, '{}'::jsonb) || '{"insuranceRfq": true}'::jsonb
 WHERE tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid;
