-- 0342 — Investment Options' query sheet, rows 43–52 (2026-12-11).
--
-- 1. Seven per-firm flags (config/feature-flags.ts), Investment Options only.
-- 2. The 2,004 "purchases" the Reconciliation page's "Sync all to CRM" posted
--    on 5 Dec 2026 are what clients already held, so they become opening
--    balances: out of the Transactions list and of every business figure
--    (₹3.27 Cr had read as December purchases). Units and amounts are kept.
-- 3. Each KFintech holding gets the date its balance runs to. The statements
--    imported on 27 Nov 2026 include transactions up to 26 Nov for LIC, UTI,
--    Edelweiss, Invesco and Motilal Oswal and 25 Nov for the rest (read from the
--    files' own "Transaction Date"). AUM then adds what the daily feed brought
--    since. CAMS's daily file restates balances, so CAMS folios need no date.
--
-- Every statement names the firm; no other firm's row is touched.

SET LOCAL statement_timeout = '10min';
SET LOCAL lock_timeout = '30s';

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"businessEntriesDetail": true, "sipBookRejections": true, "openingBalances": true, "statementRollForward": true, "rtaNameInKey": true, "schemeFullNames": true, "subTaskAttachments": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid;

UPDATE transactions
   SET type = 'opening_balance', updated_at = now()
 WHERE tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND source_feed = 'other' AND type = 'purchase'
   AND dedup_key LIKE 'recon-sync:%';

UPDATE folios f
   SET schemes = (
         SELECT jsonb_agg(CASE WHEN leg ? 'units' AND NOT leg ? 'snapshotDate'
                               THEN leg || jsonb_build_object('snapshotDate',
                                      CASE WHEN f.amc_code IN ('102', '108', '118', '120', '127') THEN '2026-11-26' ELSE '2026-11-25' END)
                               ELSE leg END ORDER BY n)
           FROM jsonb_array_elements(f.schemes) WITH ORDINALITY AS x(leg, n)),
       updated_at = now()
 WHERE f.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND f.rta = 'kfintech'
   AND jsonb_typeof(f.schemes) = 'array'
   AND EXISTS (SELECT 1 FROM jsonb_array_elements(f.schemes) leg WHERE leg ? 'units' AND NOT leg ? 'snapshotDate');
