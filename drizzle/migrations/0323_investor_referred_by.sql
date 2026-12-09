-- Who referred a client, as a link to that client's record (2026-12-08). A lead already names its
-- referrer (leads.referred_by_investor_id); converting it kept only the name, in
-- investors.referral_client_name. See src/lib/investors/referred-by.ts.
--
-- Idempotent. The backfill runs across firms, so it sets the platform flag the tenant_isolation policy
-- honours (local to this file's transaction).
SELECT set_config('app.is_platform_admin', 'true', true);

ALTER TABLE investors ADD COLUMN IF NOT EXISTS referred_by_investor_id uuid REFERENCES investors(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS investors_referred_by_idx ON investors (referred_by_investor_id) WHERE referred_by_investor_id IS NOT NULL;

-- Clients already converted from a referred lead. A referrer since merged leads to the record kept.
UPDATE investors i
   SET referred_by_investor_id = r.id,
       referral_client_name = COALESCE(NULLIF(btrim(i.referral_client_name), ''), r.name),
       updated_at = now()
  FROM (SELECT DISTINCT ON (l.converted_investor_id)
               l.converted_investor_id AS client_id, l.tenant_id, l.referred_by_investor_id AS referrer_id
          FROM leads l
         WHERE l.converted_investor_id IS NOT NULL AND l.referred_by_investor_id IS NOT NULL
         ORDER BY l.converted_investor_id, l.created_at) s
  JOIN investors o ON o.id = s.referrer_id AND o.tenant_id = s.tenant_id
  JOIN investors r ON r.id = COALESCE(o.merged_into_id, o.id) AND r.tenant_id = s.tenant_id
 WHERE i.id = s.client_id AND i.tenant_id = s.tenant_id
   AND i.referred_by_investor_id IS NULL AND r.id <> i.id;
