-- We Care Freedom Wealth (ARN-249212), 2026-12-31: Business Entry changes.
-- A column for Associate Name, and for this one firm (matched by ARN): the two
-- switches (entryShortForm, entryAssociateName), its associate names, and MFU,
-- NSE, CAMS, KFintech and AMC at the top of its Platform list. Idempotent.

ALTER TABLE business_entries ADD COLUMN IF NOT EXISTS associate_name text;

-- subscriptions, tenants and master_values force row-level security; this finds
-- the firm by ARN across tenants, so it runs with the platform flag the
-- tenant_isolation policy honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"entryShortForm": true, "entryAssociateName": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212')
   AND NOT (COALESCE(s.feature_flags_override, '{}'::jsonb) @> '{"entryShortForm": true, "entryAssociateName": true}'::jsonb);

INSERT INTO master_values (id, tenant_id, master_type, key, label, sort_order, is_active, is_system_default, created_at, updated_at)
SELECT gen_random_uuid(), t.id, 'business_associate', a.key, a.label, a.ord, true, false, now(), now()
  FROM tenants t
 CROSS JOIN (VALUES
   ('dhiraj_patel', 'Dhiraj Patel', 1), ('dixita_patel_bhopalbhai', 'Dixita Patel (Bhopalbhai)', 2),
   ('harikrushna_gadhvi', 'Harikrushna Gadhvi', 3), ('jinal_mehta', 'Jinal Mehta', 4), ('lalit_panwar', 'Lalit Panwar', 5),
   ('manali_patel', 'Manali Patel', 6), ('mitali_rana', 'Mitali Rana', 7), ('pavan_sachdev', 'Pavan Sachdev', 8),
   ('shital_parikh', 'Shital Parikh', 9), ('shradhha_patel', 'Shradhha Patel', 10), ('siddharth_verma', 'Siddharth Verma', 11),
   ('sonal_bharvad', 'Sonal Bharvad', 12)
 ) AS a(key, label, ord)
 WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212'
ON CONFLICT (tenant_id, master_type, key) DO NOTHING;

-- Negative orders sit above the rest of the list (as migration 0350 did).
INSERT INTO master_values (id, tenant_id, master_type, key, label, sort_order, is_active, is_system_default, created_at, updated_at)
SELECT gen_random_uuid(), t.id, 'business_platform', p.key, p.label, p.ord, true, true, now(), now()
  FROM tenants t
 CROSS JOIN (VALUES ('mfu', 'MFU', -5), ('nse', 'NSE', -4), ('cams', 'CAMS', -3), ('kfintech', 'KFintech', -2), ('amc', 'AMC', -1)) AS p(key, label, ord)
 WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212'
ON CONFLICT (tenant_id, master_type, key) DO UPDATE SET sort_order = EXCLUDED.sort_order, is_active = true, updated_at = now();
