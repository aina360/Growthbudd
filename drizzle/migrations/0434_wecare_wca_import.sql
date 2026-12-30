-- 0434 — We Care: the import from their insurance CRM (2026-12-30).
--
-- Switches the per-firm flag wcaImport on for We Care Freedom Wealth, matched by its tenant id
-- (a database without that firm changes nothing). It shows Clients -> Import -> "From WCA CRM"
-- (lib/imports/wca) to a person who may edit every client and every policy. Loads no data.

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"wcaImport": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND COALESCE(s.feature_flags_override ->> 'wcaImport', 'false') <> 'true';
