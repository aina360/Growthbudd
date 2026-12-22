-- Shah Financial Services (ARN-173086), 2026-12-22: an Additional purchase, Redemption
-- or SIP of a client with more than one bank account can say which bank to use, on the
-- New task form and on a Business Entry. That is the per-firm switch "Preferred bank on
-- Additional purchase, Redemption and SIP" (feature flag preferredBankChoice,
-- src/config/feature-flags.ts), switched on here for this one firm, matched by its ARN.
--
-- A Business Entry line keeps the choice as a short label (bank, last four of the
-- account, IFSC). The table already has its tenant_isolation policy.
--
-- Idempotent. No existing row changes.

ALTER TABLE business_entry_lines ADD COLUMN IF NOT EXISTS preferred_bank text;

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"preferredBankChoice": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '173086')
   AND COALESCE(s.feature_flags_override ->> 'preferredBankChoice', 'false') <> 'true';
