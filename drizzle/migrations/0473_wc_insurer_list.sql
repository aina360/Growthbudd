-- We Care, 2026-12-31. Settings -> Company master starts without life insurers and
-- without Oriental and ECGC; the insurance team's own CRM offers them, so this firm
-- gets them too. A company already listed under the same name is left alone.
SELECT set_config('app.is_platform_admin', 'true', true);
SELECT set_config('app.tenant_id', 'd096ac77-7051-4244-b97f-ea5d04d64c17', true);

INSERT INTO master_values (id, tenant_id, master_type, key, label, sort_order, is_active, is_system_default, created_at, updated_at)
SELECT gen_random_uuid(), t.id, p.type, p.key, p.label, p.ord, true, true, now(), now()
  FROM tenants t
 CROSS JOIN (VALUES
   ('company_general', 'the_oriental_insurance_co_ltd', 'The Oriental Insurance Co Ltd', 38),
   ('company_general', 'ecgc_ltd', 'ECGC Ltd', 39),
   ('company_life', 'life_insurance_corporation_of_india', 'Life Insurance Corporation of India', 1),
   ('company_life', 'acko_life_insurance_ltd', 'Acko Life Insurance Ltd', 2),
   ('company_life', 'aditya_birla_sun_life_insurance_co_ltd', 'Aditya Birla Sun Life Insurance Co Ltd', 3),
   ('company_life', 'ageas_federal_life_insurance_co_ltd', 'Ageas Federal Life Insurance Co Ltd', 4),
   ('company_life', 'aviva_life_insurance_co_india_ltd', 'Aviva Life Insurance Co India Ltd', 5),
   ('company_life', 'axis_max_life_insurance_ltd', 'Axis Max Life Insurance Ltd', 6),
   ('company_life', 'bajaj_life_insurance_ltd', 'Bajaj Life Insurance Ltd', 7),
   ('company_life', 'bandhan_life_insurance_ltd', 'Bandhan Life Insurance Ltd', 8),
   ('company_life', 'bharti_axa_life_insurance_co_ltd', 'Bharti AXA Life Insurance Co Ltd', 9),
   ('company_life', 'canara_hsbc_life_insurance_co_ltd', 'Canara HSBC Life Insurance Co Ltd', 10),
   ('company_life', 'creditaccess_life_insurance_ltd', 'CreditAccess Life Insurance Ltd', 11),
   ('company_life', 'edelweiss_life_insurance_co_ltd', 'Edelweiss Life Insurance Co Ltd', 12),
   ('company_life', 'generali_central_life_insurance_co_ltd', 'Generali Central Life Insurance Co Ltd', 13),
   ('company_life', 'go_digit_life_insurance_ltd', 'Go Digit Life Insurance Ltd', 14),
   ('company_life', 'hdfc_life_insurance_co_ltd', 'HDFC Life Insurance Co Ltd', 15),
   ('company_life', 'icici_prudential_life_insurance_co_ltd', 'ICICI Prudential Life Insurance Co Ltd', 16),
   ('company_life', 'indiafirst_life_insurance_co_ltd', 'IndiaFirst Life Insurance Co Ltd', 17),
   ('company_life', 'kotak_mahindra_life_insurance_co_ltd', 'Kotak Mahindra Life Insurance Co Ltd', 18),
   ('company_life', 'pnb_metlife_india_insurance_co_ltd', 'PNB MetLife India Insurance Co Ltd', 19),
   ('company_life', 'pramerica_life_insurance_ltd', 'Pramerica Life Insurance Ltd', 20),
   ('company_life', 'reliance_nippon_life_insurance_co_ltd', 'Reliance Nippon Life Insurance Co Ltd', 21),
   ('company_life', 'sahara_india_life_insurance_co_ltd', 'Sahara India Life Insurance Co Ltd', 22),
   ('company_life', 'sbi_life_insurance_co_ltd', 'SBI Life Insurance Co Ltd', 23),
   ('company_life', 'shriram_life_insurance_co_ltd', 'Shriram Life Insurance Co Ltd', 24),
   ('company_life', 'star_union_dai_ichi_life_insurance_co_ltd', 'Star Union Dai-ichi Life Insurance Co Ltd', 25),
   ('company_life', 'tata_aia_life_insurance_co_ltd', 'Tata AIA Life Insurance Co Ltd', 26)
 ) AS p(type, key, label, ord)
 WHERE t.id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND NOT EXISTS (SELECT 1 FROM master_values m WHERE m.tenant_id = t.id AND m.master_type = p.type AND lower(m.label) = lower(p.label))
ON CONFLICT (tenant_id, master_type, key) DO NOTHING;
