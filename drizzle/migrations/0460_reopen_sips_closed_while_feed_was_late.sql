-- Reopen SIPs the nightly pass completed while the firm's transaction files were not arriving (2026-12-26).
--
-- completeExpiredSips (lib/finance/sip-lifecycle.ts) closes a SIP past its end date when nothing was collected on it for
-- 120 days. The 120 days were counted back from TODAY. Where the registrar's transaction file was refused (a ZIP password)
-- or late, NOBODY had an instalment in the ledger, and that silence was read as "stopped". They are now counted back from
-- the last day that registrar's ledger reaches; this puts back what the old count closed. The nightly pass closes a SIP
-- again the day the evidence is there.
--
-- Not touched: a SIP the registrar's own words ended, a transfer registration, a SIP with no instalment
-- on file, a deceased client's. Idempotent. Runs across firms, so it sets the platform flag (sips forces row security).
SELECT set_config('app.is_platform_admin', 'true', true);

WITH by_folio AS (
  SELECT t.tenant_id, t.folio_id, t.source_feed,
         max(t.order_date) FILTER (WHERE t.type = 'sip') AS last_sip,
         max(max(t.order_date)) OVER (PARTITION BY t.tenant_id, t.source_feed) AS reach
    FROM transactions t
   GROUP BY t.tenant_id, t.folio_id, t.source_feed
), life AS (
  SELECT folio_id, max(last_sip) AS last_sip, min(LEAST(reach, current_date)) AS reach
    FROM by_folio WHERE folio_id IS NOT NULL AND last_sip IS NOT NULL GROUP BY folio_id
)
UPDATE sips s
   SET status = 'active', updated_at = now()
  FROM life l
 WHERE l.folio_id = s.folio_id
   AND s.status = 'completed'
   AND s.end_date IS NOT NULL AND s.end_date < (now() AT TIME ZONE 'Asia/Kolkata')::date
   -- the old count said stopped, the ledger's own reach does not
   AND l.last_sip < current_date - 120
   AND l.last_sip >= l.reach - 120
   AND (s.remarks IS NULL
        OR s.remarks !~* 'terminat|cancel|ceas|stop|closed|inactive|revok|reject|revers|expir|matur|goal|complet|mandate incomplete|not a sip|duplicate')
   AND NOT EXISTS (SELECT 1 FROM investors d WHERE d.id = s.investor_id AND d.date_of_demise IS NOT NULL);

-- The per-client cache of the active SIP amount follows (daily SIPs count 21 business days a month).
UPDATE investors i SET active_sip_amount = v.amt
  FROM (
    SELECT i2.id, ROUND(COALESCE(SUM(
             CASE s.frequency
               WHEN 'daily' THEN s.amount * 21
               WHEN 'weekly' THEN s.amount * 52.0 / 12 WHEN 'fortnightly' THEN s.amount * 26.0 / 12
               WHEN 'quarterly' THEN s.amount / 3 WHEN 'half_yearly' THEN s.amount / 6
               WHEN 'yearly' THEN s.amount / 12
               ELSE s.amount END), 0), 2) AS amt
      FROM investors i2 LEFT JOIN sips s ON s.investor_id = i2.id AND s.status = 'active'
     GROUP BY i2.id
  ) v
 WHERE i.id = v.id AND i.active_sip_amount IS DISTINCT FROM v.amt;
