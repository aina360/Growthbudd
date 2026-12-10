-- 0335 Tenant policies that Postgres can use as an INDEX condition.
--
-- The standard tenant_isolation policy is
--     tenant_id = app_tenant_id() OR app_is_platform_admin()
-- Because of the OR, the planner cannot use tenant_id as an index condition: a query that leaves
-- the tenant to RLS reads EVERY firm's rows in its range and filters afterwards, and an index that
-- leads with tenant_id goes unused. Measured on 900k synthetic rows (one big firm, 59 small): a small
-- firm's date-range query 31 ms -> 0.9 ms, a one-client lookup 19 ms -> 0.06 ms; a platform-admin
-- full scan got faster too (366 -> 175 ms). See scripts/rls-planner-probe.sql.
--
-- The index-friendly equivalent (same rows visible, same WITH CHECK):
--     tenant_id = ANY (CASE WHEN app_is_platform_admin()
--                           THEN ARRAY(SELECT t.id FROM public.tenants t)
--                           ELSE ARRAY[app_tenant_id()] END)
-- For a firm the array has one element and the tenants subquery is never executed (an InitPlan);
-- for a platform admin it is every tenant, evaluated once per statement, not once per row.
--
-- THIS FILE ONLY DEFINES THE TOOLS. The rewrite itself is done by the migration runner after every
-- migrate run (scripts/lib/rls-policies.ts), one table at a time, each in its own transaction with a
-- short lock_timeout, so a busy table cannot stall a deploy and a table created later by an older
-- copy-paste migration is converted on the next run. It only touches a policy that is EXACTLY the
-- standard old shape; bespoke policies are left alone and reported.
-- Undo: `npx tsx scripts/rls-normalize.ts --revert`.

-- Normalise a deparsed expression: lower case, no whitespace, no parentheses.
CREATE OR REPLACE FUNCTION app_policy_norm(e text) RETURNS text
LANGUAGE sql IMMUTABLE AS
$$ SELECT lower(regexp_replace(COALESCE(e, ''), '[[:space:]()]', '', 'g')) $$;

-- 'none' (no tenant_isolation policy) | 'old' | 'new' | 'other' (bespoke, never rewritten)
CREATE OR REPLACE FUNCTION app_tenant_policy_shape(p_table regclass) RETURNS text
LANGUAGE plpgsql STABLE AS
$$
DECLARE
  r record;
  q text;
  c text;
BEGIN
  SELECT p.qual, p.with_check INTO r
  FROM pg_policies p
  JOIN pg_class cl ON cl.relname = p.tablename
  JOIN pg_namespace ns ON ns.oid = cl.relnamespace AND ns.nspname = p.schemaname
  WHERE cl.oid = p_table AND p.policyname = 'tenant_isolation';
  IF NOT FOUND THEN
    RETURN 'none';
  END IF;
  q := app_policy_norm(r.qual);
  -- a policy written with USING only checks writes against the same expression
  c := CASE WHEN r.with_check IS NULL THEN q ELSE app_policy_norm(r.with_check) END;
  IF c = q AND q = 'tenant_id=app_tenant_idorapp_is_platform_admin' THEN
    RETURN 'old';
  END IF;
  IF c = q AND q LIKE 'tenant_id=anycasewhenapp_is_platform_adminthenarrayselect%' THEN
    RETURN 'new';
  END IF;
  RETURN 'other';
END
$$;

-- Is the new shape guaranteed to show a platform admin EXACTLY the rows the old one did? The old shape
-- let an admin see every row, even one whose tenant_id is NULL or names a firm that no longer exists;
-- the new shape lists the ids in `tenants`. They are identical only when tenant_id is NOT NULL and has
-- a foreign key to tenants(id). A table that does not qualify is left on the old shape and reported.
CREATE OR REPLACE FUNCTION app_tenant_policy_eligible(p_table regclass) RETURNS boolean
LANGUAGE sql STABLE AS
$$
  SELECT COALESCE((
    SELECT a.attnotnull AND EXISTS (
      SELECT 1 FROM pg_constraint c
      WHERE c.conrelid = p_table AND c.contype = 'f'
        AND c.confrelid = 'public.tenants'::regclass
        AND c.conkey = ARRAY[a.attnum]::int2[]
    )
    FROM pg_attribute a
    WHERE a.attrelid = p_table AND a.attname = 'tenant_id' AND NOT a.attisdropped
  ), false)
$$;

-- Move ONE table to the new (p_new = true) or back to the old shape. Returns whether it changed.
-- Needs the table owner (the migrate role); the app role cannot run it.
CREATE OR REPLACE FUNCTION app_set_tenant_policy(p_table regclass, p_new boolean) RETURNS boolean
LANGUAGE plpgsql AS
$$
DECLARE
  shape text := app_tenant_policy_shape(p_table);
  expr text;
BEGIN
  IF p_new AND shape = 'old' THEN
    IF NOT app_tenant_policy_eligible(p_table) THEN
      RETURN false;
    END IF;
    expr := 'tenant_id = ANY (CASE WHEN app_is_platform_admin() THEN ARRAY(SELECT t.id FROM public.tenants t) ELSE ARRAY[app_tenant_id()] END)';
  ELSIF NOT p_new AND shape = 'new' THEN
    expr := 'tenant_id = app_tenant_id() OR app_is_platform_admin()';
  ELSE
    RETURN false;
  END IF;
  EXECUTE format('ALTER POLICY tenant_isolation ON %s USING (%s) WITH CHECK (%s)', p_table, expr, expr);
  RETURN true;
END
$$;

-- Every table in public that carries a tenant_isolation policy.
CREATE OR REPLACE FUNCTION app_tenant_policy_tables() RETURNS SETOF regclass
LANGUAGE sql STABLE AS
$$
  SELECT (quote_ident(p.schemaname) || '.' || quote_ident(p.tablename))::regclass
  FROM pg_policies p
  WHERE p.policyname = 'tenant_isolation' AND p.schemaname = 'public'
  ORDER BY 1
$$;

REVOKE ALL ON FUNCTION app_set_tenant_policy(regclass, boolean) FROM PUBLIC;
