-- Akshar Invest (ARN-110756), 2026-12-21: a SIP line on a Business Entry asks two
-- dates, the SIP start date and a SIP reminder date. That is the per-firm switch
-- "Business entries: SIP start date and SIP reminder date" (feature flag sipEntryDates,
-- src/config/feature-flags.ts). Switched on here for this one firm, matched by its ARN;
-- any other firm gets it from Aina Admin -> the firm -> Feature flags.
--
-- The start date already has its column (0345, business_entry_lines.sip_start_date).
-- This adds the reminder date's column: nullable, no default, so no existing row changes.
-- Idempotent. Only the one key of the firm's own override is set.

ALTER TABLE business_entry_lines ADD COLUMN IF NOT EXISTS sip_reminder_date date;

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"sipEntryDates": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756')
   AND COALESCE(s.feature_flags_override ->> 'sipEntryDates', 'false') <> 'true';
