-- Master settings -> Client Categories (2026-12-09): a firm can rename the four
-- client categories (A-D) it grades clients by, and switch one off. The stored
-- value on a client stays the letter (investors.client_category), which the
-- dashboards, filters and exports depend on; the master holds the NAME shown.
--
-- The master 'client_category' used to be seeded with client TYPES (Individual,
-- HUF, NRI ...). Nothing ever read those rows - the client type is
-- investors.investor_category, with its own fixed list - so the system-default
-- ones are removed and every firm gets Category A-D. A row a firm made itself
-- (is_system_default = false) is left alone. Idempotent.

-- master_values forces row-level security and this runs across every firm, so it
-- uses the platform flag the tenant_isolation policy honours (local to this file's
-- transaction).
SELECT set_config('app.is_platform_admin', 'true', true);

DELETE FROM master_values
 WHERE master_type = 'client_category'
   AND is_system_default
   AND key IN ('individual', 'huf', 'nri', 'corporate', 'trust', 'minor', 'partnership');

INSERT INTO master_values (id, tenant_id, master_type, key, label, sort_order, is_active, is_system_default, created_at, updated_at)
SELECT gen_random_uuid(), t.id, 'client_category', c.key, 'Category ' || c.key, c.ord, true, true, now(), now()
  FROM tenants t
 CROSS JOIN (VALUES ('A', 1), ('B', 2), ('C', 3), ('D', 4)) AS c(key, ord)
ON CONFLICT (tenant_id, master_type, key) DO NOTHING;
