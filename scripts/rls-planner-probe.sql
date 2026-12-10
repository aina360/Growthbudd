-- RLS planner probe (CI-only, throwaway database). Compares the CURRENT tenant policy with two candidates
-- on synthetic data: one big firm (600k rows) and 59 small ones, a non-privileged role, EXPLAIN ANALYZE.
\set ON_ERROR_STOP on
\timing off
\pset pager off

DROP SCHEMA IF EXISTS probe CASCADE;
CREATE SCHEMA probe;
SET search_path = probe, public;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'probe_app') THEN
    CREATE ROLE probe_app NOSUPERUSER NOBYPASSRLS LOGIN PASSWORD 'probe';
  END IF;
END $$;

-- same helpers as drizzle/migrations/0001a_rls_policies.sql
CREATE OR REPLACE FUNCTION probe.app_tenant_id() RETURNS uuid AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;
CREATE OR REPLACE FUNCTION probe.app_is_platform_admin() RETURNS boolean AS $$
  SELECT COALESCE(current_setting('app.is_platform_admin', true) = 'true', false);
$$ LANGUAGE sql STABLE;

CREATE TABLE probe.tenants (id uuid PRIMARY KEY);
INSERT INTO probe.tenants SELECT md5('t' || g)::uuid FROM generate_series(0, 59) g;

-- candidate A: opaque function returning the visible tenant ids
CREATE OR REPLACE FUNCTION probe.app_visible_tenants() RETURNS uuid[] AS $$
  SELECT CASE WHEN COALESCE(current_setting('app.is_platform_admin', true) = 'true', false)
              THEN ARRAY(SELECT id FROM probe.tenants)
              ELSE ARRAY[NULLIF(current_setting('app.tenant_id', true), '')::uuid] END;
$$ LANGUAGE sql STABLE;

CREATE TABLE probe.t_old  (id bigserial PRIMARY KEY, tenant_id uuid NOT NULL, investor_id uuid NOT NULL, order_date date NOT NULL, amount numeric NOT NULL);
CREATE TABLE probe.t_a    (LIKE probe.t_old INCLUDING ALL);
CREATE TABLE probe.t_b    (LIKE probe.t_old INCLUDING ALL);

-- data: tenant 0 is the big firm
INSERT INTO probe.t_old (tenant_id, investor_id, order_date, amount)
SELECT md5('t' || (CASE WHEN g <= 600000 THEN 0 ELSE 1 + (g % 59) END))::uuid,
       md5('i' || (g % 4000))::uuid,
       DATE '2024-01-01' + (g % 700),
       (g % 1000)
FROM generate_series(1, 900000) g;
INSERT INTO probe.t_a (tenant_id, investor_id, order_date, amount) SELECT tenant_id, investor_id, order_date, amount FROM probe.t_old;
INSERT INTO probe.t_b (tenant_id, investor_id, order_date, amount) SELECT tenant_id, investor_id, order_date, amount FROM probe.t_old;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['t_old', 't_a', 't_b'] LOOP
    EXECUTE format('CREATE INDEX ON probe.%I (tenant_id, investor_id, order_date)', t);
    EXECUTE format('CREATE INDEX ON probe.%I (order_date)', t);
    EXECUTE format('ALTER TABLE probe.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE probe.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- CURRENT policy
CREATE POLICY tenant_isolation ON probe.t_old FOR ALL
  USING (tenant_id = probe.app_tenant_id() OR probe.app_is_platform_admin())
  WITH CHECK (tenant_id = probe.app_tenant_id() OR probe.app_is_platform_admin());
-- candidate A: = ANY(opaque stable function)
CREATE POLICY tenant_isolation ON probe.t_a FOR ALL
  USING (tenant_id = ANY (probe.app_visible_tenants()))
  WITH CHECK (tenant_id = ANY (probe.app_visible_tenants()));
-- candidate B: the same idea written inline so the "all tenants" list is a once-per-statement InitPlan
CREATE POLICY tenant_isolation ON probe.t_b FOR ALL
  USING (tenant_id = ANY (CASE WHEN probe.app_is_platform_admin() THEN ARRAY(SELECT id FROM probe.tenants) ELSE ARRAY[probe.app_tenant_id()] END))
  WITH CHECK (tenant_id = ANY (CASE WHEN probe.app_is_platform_admin() THEN ARRAY(SELECT id FROM probe.tenants) ELSE ARRAY[probe.app_tenant_id()] END));

-- VACUUM sets hint bits and the visibility map and ANALYZE gathers stats, then warm the cache, so the
-- timings below compare plans and not first-touch disk reads.
VACUUM (ANALYZE) probe.t_old;
VACUUM (ANALYZE) probe.t_a;
VACUUM (ANALYZE) probe.t_b;
\o /dev/null
SELECT count(*) FROM probe.t_old; SELECT count(*) FROM probe.t_a; SELECT count(*) FROM probe.t_b;
SELECT count(*) FROM probe.t_old; SELECT count(*) FROM probe.t_a; SELECT count(*) FROM probe.t_b;
\o

GRANT USAGE ON SCHEMA probe TO probe_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA probe TO probe_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA probe TO probe_app;

SELECT 'rows' AS what, (SELECT count(*) FROM probe.t_old) AS t_old, (SELECT count(*) FROM probe.t_a) AS t_a, (SELECT count(*) FROM probe.t_b) AS t_b;

-- ============ plans and timings, as the non-privileged role ============
SET ROLE probe_app;

\echo
\echo '######## SMALL FIRM, query that does NOT name tenant_id (relies on RLS only): order_date range'
SELECT set_config('app.tenant_id', md5('t' || 7)::text, false);
SELECT set_config('app.is_platform_admin', '', false);
\echo '--- CURRENT'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT count(*), sum(amount) FROM probe.t_old WHERE order_date BETWEEN '2024-03-01' AND '2024-03-31';
\echo '--- A'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT count(*), sum(amount) FROM probe.t_a WHERE order_date BETWEEN '2024-03-01' AND '2024-03-31';
\echo '--- B'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT count(*), sum(amount) FROM probe.t_b WHERE order_date BETWEEN '2024-03-01' AND '2024-03-31';

\echo
\echo '######## SMALL FIRM, one client (investor_id only): the (tenant_id, investor_id, order_date) index should lead'
SELECT set_config('app.tenant_id', md5('t' || 7)::text, false);
\echo '--- CURRENT'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT count(*) FROM probe.t_old WHERE investor_id = md5('i' || 123)::uuid;
\echo '--- A'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT count(*) FROM probe.t_a WHERE investor_id = md5('i' || 123)::uuid;
\echo '--- B'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT count(*) FROM probe.t_b WHERE investor_id = md5('i' || 123)::uuid;

\echo
\echo '######## BIG FIRM, same date-range query'
SELECT set_config('app.tenant_id', md5('t' || 0)::text, false);
\echo '--- CURRENT'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT count(*), sum(amount) FROM probe.t_old WHERE order_date BETWEEN '2024-03-01' AND '2024-03-31';
\echo '--- A'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT count(*), sum(amount) FROM probe.t_a WHERE order_date BETWEEN '2024-03-01' AND '2024-03-31';
\echo '--- B'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT count(*), sum(amount) FROM probe.t_b WHERE order_date BETWEEN '2024-03-01' AND '2024-03-31';

\echo
\echo '######## PLATFORM ADMIN (workers/system), full scan of everything: must not get slower'
SELECT set_config('app.tenant_id', '', false);
SELECT set_config('app.is_platform_admin', 'true', false);
\echo '--- CURRENT'
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT count(*), sum(amount) FROM probe.t_old;
\echo '--- A'
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT count(*), sum(amount) FROM probe.t_a;
\echo '--- B'
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT count(*), sum(amount) FROM probe.t_b;

\echo
\echo '######## ISOLATION checks (each must say what is expected)'
SELECT set_config('app.is_platform_admin', '', false);
SELECT set_config('app.tenant_id', md5('t' || 7)::text, false);
SELECT 'small-firm sees only itself (expect 1 distinct tenant)' AS check,
  (SELECT count(DISTINCT tenant_id) FROM probe.t_old) AS cur, (SELECT count(DISTINCT tenant_id) FROM probe.t_a) AS a, (SELECT count(DISTINCT tenant_id) FROM probe.t_b) AS b;
SELECT set_config('app.tenant_id', '', false);
SELECT 'no tenant, not admin sees nothing (expect 0 rows)' AS check,
  (SELECT count(*) FROM probe.t_old) AS cur, (SELECT count(*) FROM probe.t_a) AS a, (SELECT count(*) FROM probe.t_b) AS b;
SELECT set_config('app.is_platform_admin', 'true', false);
SELECT 'platform admin sees every firm (expect 60)' AS check,
  (SELECT count(DISTINCT tenant_id) FROM probe.t_old) AS cur, (SELECT count(DISTINCT tenant_id) FROM probe.t_a) AS a, (SELECT count(DISTINCT tenant_id) FROM probe.t_b) AS b;
SELECT set_config('app.is_platform_admin', '', false);
SELECT set_config('app.tenant_id', md5('t' || 7)::text, false);
DO $$
DECLARE tbl text; ok int := 0; blocked int := 0;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['t_old', 't_a', 't_b'] LOOP
    BEGIN
      EXECUTE format('INSERT INTO probe.%I (tenant_id, investor_id, order_date, amount) VALUES (%L, %L, now(), 1)', tbl, md5('t' || 8)::uuid, md5('i' || 1)::uuid);
      RAISE NOTICE '% : cross-tenant INSERT was ALLOWED (BAD)', tbl;
    EXCEPTION WHEN insufficient_privilege OR others THEN
      RAISE NOTICE '% : cross-tenant INSERT blocked (good): %', tbl, SQLERRM;
    END;
  END LOOP;
END $$;
RESET ROLE;
