-- 0401 — Zoho preview / load as a background job (FinFreedom33 LLP, 2026-12-23).
--
-- A preview or load of 6,500 clients (later 17,000 folios, 13,000 tasks) takes longer than the load
-- balancer's idle timeout, so the request answered 502 with nothing. The screen now only QUEUES a job;
-- the zoho worker runs it and keeps here, per job: its state, what it is doing, the final result
-- (counts, rows left out and why, owners with no Aina user) or the error it stopped on. The screen
-- polls this row, so the result is still there after a refresh.
--
-- Additive only.

CREATE TABLE IF NOT EXISTS zoho_load_jobs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  module          text NOT NULL,
  dry_run         boolean NOT NULL,
  unmatched_to_me boolean NOT NULL DEFAULT false,
  -- queued · running · done · failed
  state           text NOT NULL DEFAULT 'queued',
  -- What the worker is doing right now, for the screen.
  stage           text,
  -- Who asked, and the access they asked with: the load runs as them.
  requested_by    uuid,
  actor_branch_id uuid,
  actor_roles     text[] NOT NULL DEFAULT '{}',
  result          jsonb,
  error           text,
  queued_at       timestamptz NOT NULL DEFAULT now(),
  started_at      timestamptz,
  finished_at     timestamptz,
  -- The worker touches this while it works: a running job whose heartbeat stops is failed as interrupted.
  heartbeat_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zoho_load_jobs_latest_idx ON zoho_load_jobs (tenant_id, module, dry_run, created_at DESC);
CREATE INDEX IF NOT EXISTS zoho_load_jobs_active_idx ON zoho_load_jobs (state) WHERE state IN ('queued', 'running');

ALTER TABLE zoho_load_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE zoho_load_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON zoho_load_jobs;
CREATE POLICY tenant_isolation ON zoho_load_jobs
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());
