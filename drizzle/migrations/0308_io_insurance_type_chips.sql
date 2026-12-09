-- 0308 — Policy-type chips on the insurance lists, for Investment Options
-- (2026-11-30).
--
-- Health, Motor, Term … chips with counts above the Life / General Insurance
-- policy lists (insuranceTypeChips flag, config/feature-flags.ts;
-- components/insurance/PolicyRegister.tsx). Matched by the firm's tenant id
-- (a database without that firm changes nothing); only that one key of the
-- firm's own override is set. No schema change.

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"insuranceTypeChips": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND COALESCE(s.feature_flags_override ->> 'insuranceTypeChips', 'false') <> 'true';
