-- Shah Financial Services (ARN-173086), 2026-12-23: a proposal made outside the CRM can
-- be uploaded as a PDF in the Proposals module, attached to a client and emailed to
-- them. That is the per-firm switch "Proposals: upload a PDF" (feature flag
-- proposalPdfUpload, src/config/feature-flags.ts), switched on here for this one firm,
-- matched by its ARN.
--
-- proposals.uploaded_pdf holds the stored file of such a proposal ({ key, name, size }),
-- written by the server only. The table already has its tenant_isolation policy.
--
-- Idempotent. No existing row changes.

ALTER TABLE proposals ADD COLUMN IF NOT EXISTS uploaded_pdf jsonb;

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"proposalPdfUpload": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '173086')
   AND COALESCE(s.feature_flags_override ->> 'proposalPdfUpload', 'false') <> 'true';
