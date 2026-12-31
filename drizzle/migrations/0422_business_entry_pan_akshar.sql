-- Akshar Invest (ARN-110756), 2026-12-28: Business Entries show the client's PAN.
-- Picking a client fills a "PAN Card" box from their profile, the entry page shows
-- it and the export offers it as a field. That is the per-firm switch "Business
-- entries: the client's PAN" (feature flag businessEntryPan, src/config/feature-flags.ts),
-- switched on here for this one firm, matched by its ARN. No column: the PAN is read
-- from the client's record.
--
-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction. Idempotent.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"businessEntryPan": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756')
   AND COALESCE(s.feature_flags_override ->> 'businessEntryPan', 'false') <> 'true';
