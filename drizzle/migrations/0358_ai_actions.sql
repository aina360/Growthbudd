-- 0358 — Aina CRM Copilot prepares work; the user approves it (2026-12-16).
--
-- The assistant may now PREPARE a task, a task for each client in a list, or a
-- review meeting. Each proposal is one row here, shown in the chat as a card.
-- Nothing is created until the user who asked presses approve; approval runs
-- the CRM's own create APIs as that user (lib/ai/assistant/execute.ts), so the
-- row only records what was proposed, who decided, and what it created.
--
-- Raw SQL only (not in the Drizzle schema), like ai_copilot_interactions.
-- Additive + idempotent. Tenant-scoped with RLS like every domain table.

CREATE TABLE IF NOT EXISTS ai_actions (
  id          uuid PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  user_id     uuid NOT NULL,            -- who asked; only they may approve
  chat_id     uuid,
  message_id  uuid,                     -- the assistant turn that shows the card
  kind        text NOT NULL,            -- create_task | create_tasks | schedule_meeting
  payload     jsonb NOT NULL,           -- as proposed, then as approved
  status      text NOT NULL DEFAULT 'proposed', -- proposed | running | done | failed | cancelled
  result      jsonb,                    -- what it created, per item
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_at  timestamptz
);

CREATE INDEX IF NOT EXISTS ai_actions_tenant_user_idx ON ai_actions (tenant_id, user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_actions_message_idx     ON ai_actions (tenant_id, message_id);

ALTER TABLE ai_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_actions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_actions;
CREATE POLICY tenant_isolation ON ai_actions
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());
