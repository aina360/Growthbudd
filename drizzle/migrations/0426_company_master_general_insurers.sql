-- Settings -> Company master (2026-12-28): the companies whose products a firm
-- places, in three sections (Life Insurance, General Insurance, Fixed Deposits),
-- kept in master_values. Every firm gets the General Insurance list supplied with
-- the request; new firms get the same from MASTER_SEEDS. Life and Fixed Deposits
-- start empty. Idempotent: an existing row is left alone.

-- master_values forces row-level security and this runs across every firm, so it
-- uses the platform flag the tenant_isolation policy honours (local to this file's
-- transaction).
SELECT set_config('app.is_platform_admin', 'true', true);

INSERT INTO master_values (id, tenant_id, master_type, key, label, sort_order, is_active, is_system_default, created_at, updated_at)
SELECT gen_random_uuid(), t.id, 'company_general', p.key, p.label, p.ord, true, true, now(), now()
  FROM tenants t
 CROSS JOIN (VALUES
   ('agricultural_insurance_co_ltd', 'Agricultural Insurance Co Ltd', 1),
   ('acko_general_insurance_limited', 'Acko General Insurance Limited', 2),
   ('bajaj_allianz_general_insurance_co_ltd', 'Bajaj Allianz General Insurance Co Ltd', 3),
   ('bharti_axa_general_insurance_co_ltd', 'Bharti AXA General Insurance Co Ltd', 4),
   ('cholamandalam_ms_general_insurance', 'Cholamandalam MS General Insurance', 5),
   ('edelweiss_general_insurance_co_ltd', 'Edelweiss General Insurance Co Ltd', 6),
   ('generali_india_insurance_co_ltd', 'Generali India Insurance Co Ltd', 7),
   ('go_digit_general_insurance_limited', 'Go Digit General Insurance Limited', 8),
   ('hdfc_ergo_general_insurance_co_ltd', 'HDFC Ergo General Insurance Co Ltd', 9),
   ('icici_lombard_general_insurance_co_ltd', 'ICICI Lombard General Insurance Co Ltd', 10),
   ('indusind_general_insurance_co_ltd', 'Indusind General Insurance Co Ltd', 11),
   ('iffco_tokio_general_insurance_co_ltd', 'IFFCO-Tokio General Insurance Co Ltd', 12),
   ('zurich_kotak_general_insurance_co_ltd', 'Zurich Kotak General Insurance Co Ltd', 13),
   ('kshema_general_insurance_co_ltd', 'Kshema General Insurance Co Ltd', 14),
   ('kiwi_general_insurance_co_ltd', 'Kiwi General Insurance Co Ltd', 15),
   ('liberty_general_insurance_ltd', 'Liberty General Insurance Ltd', 16),
   ('magma_hdi_general_insurance_co_ltd', 'Magma HDI General Insurance Co Ltd', 17),
   ('national_insurance_co_ltd', 'National Insurance Co Ltd', 18),
   ('navi_general_insurance_ltd', 'Navi General Insurance Ltd', 19),
   ('protec_general_insurance_co_ltd', 'Protec General Insurance Co Ltd', 20),
   ('raheja_qbe_general_insurance_co_ltd', 'Raheja QBE General Insurance Co Ltd', 21),
   ('royal_sundaram_general_insurance_co_ltd', 'Royal Sundaram General Insurance Co Ltd', 22),
   ('sbi_general_insurance_co_ltd', 'SBI General Insurance Co Ltd', 23),
   ('shriram_general_insurance_co_ltd', 'Shriram General Insurance Co Ltd', 24),
   ('tata_aig_general_insurance_co_ltd', 'Tata AIG General Insurance Co Ltd', 25),
   ('the_new_india_assurance_co_ltd', 'The New India Assurance Co Ltd', 26),
   ('united_india_assurance_co_ltd', 'United India Assurance Co Ltd', 27),
   ('universal_sompo_general_insurance_co_ltd', 'Universal Sompo General Insurance Co Ltd', 28),
   ('zuno_general_insurance_co_ltd', 'Zuno General Insurance Co Ltd', 29),
   ('aditya_birla_health_insurance_co_ltd', 'Aditya Birla Health Insurance Co Ltd', 30),
   ('care_health_insurance_ltd', 'Care Health Insurance Ltd', 31),
   ('manipalcigna_ttk_health_insurance_co_ltd', 'ManipalCigna TTK Health Insurance Co Ltd', 32),
   ('niva_bupa_health_insurance_co_ltd', 'Niva Bupa Health Insurance Co Ltd', 33),
   ('star_health_allied_insurance_co_ltd', 'Star Health & Allied Insurance Co Ltd', 34),
   ('prudential_health_insurance_co_ltd', 'Prudential Health Insurance Co Ltd', 35),
   ('galaxy_health_insurance_co_ltd', 'Galaxy Health Insurance Co Ltd', 36),
   ('narayana_health_insurance_co_ltd', 'Narayana Health Insurance Co Ltd', 37)
 ) AS p(key, label, ord)
ON CONFLICT (tenant_id, master_type, key) DO NOTHING;
