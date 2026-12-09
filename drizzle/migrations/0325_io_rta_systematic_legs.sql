-- 0325 — Investment Options: STP legs are STPs, not SIPs (2026-12-08).
--
-- Per-firm flag rtaSystematicLegs (config/feature-flags.ts), for Investment
-- Options only. CAMS writes an STP's two legs as a switch: the source scheme's
-- row has code SO… and nature "Systematic - To <target> …", the target's SI…
-- and "Systematic - From <source> …" (Franklin: "Systematic FTI …"). The
-- importer read "Systematic" as a SIP and stored BOTH legs as a SIP coming in —
-- about 36,000 processed legs, Rs 26 Cr each way, so money leaving a liquid or
-- balanced-advantage fund read as a new SIP into it, and the SIP / STP / SWP
-- reconciliation had no STP to show. KFintech's "S T P In" / "S T P Out" were
-- stored as lump sums.
--
-- With the flag the importer (systematicLegOf in
-- lib/integrations/cams-feed-parser.ts) stores them as STPs; this corrects the
-- rows already stored, from the registrar's own words kept in raw_feed_row.
-- Only type and direction change; status, amounts and reversal links stay.
-- Rows with no nature (the CAMS daily files since 1 Dec, whose TRXN_NATUR
-- column was not read) are corrected by re-importing those files.
--
-- The first deploy (2026-12-09) hit the migrate role's statement timeout on
-- these UPDATEs (~40,000 rows) and rolled back whole; the timeouts below are
-- for this transaction only, and finite on purpose.

SET LOCAL statement_timeout = '10min';
SET LOCAL lock_timeout = '30s';

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"rtaSystematicLegs": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid;

-- CAMS: the out leg (SO… + Systematic…).
UPDATE transactions
   SET type = 'stp', direction = 'outflow', updated_at = now()
 WHERE tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND source_feed = 'cams'
   AND type IN ('sip', 'lumpsum')
   AND upper(raw_feed_row ->> 'type') LIKE 'SO%'
   AND upper(raw_feed_row ->> 'desc') LIKE 'SYSTEMATIC%';

-- CAMS: the in leg (SI… + Systematic…; a bare SIN is a SIP code).
UPDATE transactions
   SET type = 'stp', direction = 'inflow', updated_at = now()
 WHERE tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND source_feed = 'cams'
   AND type IN ('sip', 'lumpsum')
   AND upper(raw_feed_row ->> 'type') LIKE 'SI%'
   AND upper(raw_feed_row ->> 'type') <> 'SIN'
   AND upper(raw_feed_row ->> 'desc') LIKE 'SYSTEMATIC%';

-- KFintech: "S T P Out" / "S T P In" (and their "Pre rejection" rows).
UPDATE transactions
   SET type = 'stp', direction = 'outflow', updated_at = now()
 WHERE tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND source_feed = 'kfintech'
   AND type IN ('sip', 'lumpsum')
   AND upper(btrim(raw_feed_row ->> 'desc')) LIKE 'S T P OUT%';

UPDATE transactions
   SET type = 'stp', direction = 'inflow', updated_at = now()
 WHERE tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND source_feed = 'kfintech'
   AND type IN ('sip', 'lumpsum')
   AND upper(btrim(raw_feed_row ->> 'desc')) LIKE 'S T P IN%';
