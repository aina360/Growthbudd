-- Settings -> Dropdown options gains Business Entries' Product type and Platform
-- (2026-12-14). Every firm gets the lists the form offered until now. A firm's
-- platform list also takes the names it has already typed on its entries, so
-- nothing it uses disappears from the dropdown. A firm with the
-- businessEntryPhysical switch keeps CAMS, KFintech, NSE and AMC at the top.
-- Idempotent: an existing row is left alone.

-- master_values forces row-level security and this runs across every firm, so it
-- uses the platform flag the tenant_isolation policy honours (local to this file's
-- transaction).
SELECT set_config('app.is_platform_admin', 'true', true);

INSERT INTO master_values (id, tenant_id, master_type, key, label, sort_order, is_active, is_system_default, created_at, updated_at)
SELECT gen_random_uuid(), t.id, 'business_product_type', p.key, p.label, p.ord, true, true, now(), now()
  FROM tenants t
 CROSS JOIN (VALUES
   ('mutual_fund', 'Mutual Fund', 1), ('direct_equity', 'Direct Equity / Demat', 2), ('pms', 'PMS', 3), ('aif', 'AIF', 4),
   ('sif', 'SIF', 5), ('bond', 'Bond', 6), ('ncd', 'NCD', 7), ('p2p', 'P2P', 8), ('las', 'LAS', 9), ('other', 'Other', 10)
 ) AS p(key, label, ord)
ON CONFLICT (tenant_id, master_type, key) DO NOTHING;

INSERT INTO master_values (id, tenant_id, master_type, key, label, sort_order, is_active, is_system_default, created_at, updated_at)
SELECT gen_random_uuid(), f.id, 'business_platform', p.key, p.label, p.ord, true, true, now(), now()
  FROM (SELECT t.id FROM tenants t
         WHERE EXISTS (SELECT 1 FROM subscriptions s
                        WHERE s.tenant_id = t.id AND s.feature_flags_override ->> 'businessEntryPhysical' = 'true')) AS f
 CROSS JOIN (VALUES ('cams', 'CAMS', -4), ('kfintech', 'KFintech', -3), ('nse', 'NSE', -2), ('amc', 'AMC', -1)) AS p(key, label, ord)
ON CONFLICT (tenant_id, master_type, key) DO NOTHING;

INSERT INTO master_values (id, tenant_id, master_type, key, label, sort_order, is_active, is_system_default, created_at, updated_at)
SELECT gen_random_uuid(), t.id, 'business_platform', p.key, p.label, p.ord, true, true, now(), now()
  FROM tenants t
 CROSS JOIN (VALUES
   ('physical', 'Physical', 1), ('nj', 'NJ', 2), ('motilal_oswal', 'Motilal Oswal', 3), ('piper_serica', 'Piper Serica', 4),
   ('anand_rathi', 'Anand Rathi', 5), ('phillip_capital', 'Phillip Capital', 6), ('advisorkhoj', 'Advisorkhoj', 7),
   ('ak_capital', 'AK Capital', 8), ('omni_science', 'Omni Science', 9), ('bse_star_mf', 'BSE Star MF', 10), ('mfu', 'MFU', 11)
 ) AS p(key, label, ord)
ON CONFLICT (tenant_id, master_type, key) DO NOTHING;

-- Names a firm has typed itself. A spelling that differs only in capitals or
-- punctuation from one above has the same key, so it is not added twice.
INSERT INTO master_values (id, tenant_id, master_type, key, label, sort_order, is_active, is_system_default, created_at, updated_at)
SELECT gen_random_uuid(), u.tenant_id, 'business_platform', u.key, u.label, 100, true, false, now(), now()
  FROM (
    SELECT DISTINCT ON (b.tenant_id, k.key) b.tenant_id, k.key, left(btrim(b.platform), 80) AS label
      FROM business_entries b
      JOIN tenants t ON t.id = b.tenant_id
     CROSS JOIN LATERAL (SELECT left(btrim(regexp_replace(lower(btrim(b.platform)), '[^a-z0-9]+', '_', 'g'), '_'), 80) AS key) k
     WHERE btrim(coalesce(b.platform, '')) <> '' AND k.key <> ''
     ORDER BY b.tenant_id, k.key, b.created_at DESC
  ) u
ON CONFLICT (tenant_id, master_type, key) DO NOTHING;
