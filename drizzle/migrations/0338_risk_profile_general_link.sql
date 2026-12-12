-- 0338 — The firm's general risk-profile link.
--
-- One link per firm, /rp/<token>, that the firm can send to ANY client. The
-- client types the PAN and mobile number the firm holds, and is taken to their
-- own questionnaire (/r/<token>): a first profile when they have none, a
-- re-profile when they do; the answers update that client's existing record.
-- See src/lib/risk-profile/general-link.ts.
--
-- Random so the link can be replaced if it is ever misused. NULL until the firm
-- first opens Risk Profiles -> "General link". Additive only: a running deploy
-- that does not know these columns ignores them.

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS risk_form_token text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS risk_form_enabled boolean NOT NULL DEFAULT true;

CREATE UNIQUE INDEX IF NOT EXISTS tenants_risk_form_token_unique
  ON tenants (risk_form_token);
