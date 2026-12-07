-- 0319 — Investment Options: re-check "amount differs" business lines (2026-12-07).
--
-- Per-firm flag rtaRecheckMismatch (config/feature-flags.ts), for Investment
-- Options only. A booked mutual-fund line matched to an RTA record at another
-- amount was final; the record can later be corrected or replaced by the
-- registrar (Nisarg Talatia's PGIM Midcap redemption: matched at 19,616, the
-- ledger now holds 1,00,001). With the flag the matcher (lib/business/rta-match.ts)
-- decides such a line again. Only that key of the firm's own override is set.

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"rtaRecheckMismatch": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid;
