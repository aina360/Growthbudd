-- 2026-12-18 (the firm's request): attachments on a sub-task, not only on the task.
-- A sub-task is an item of tasks.meta.checklist (it has no table of its own), so a
-- file names the item it belongs to by that item's id. NULL = a file on the task
-- itself, which every existing row stays. A file whose sub-task is later removed
-- is still the task's file; nothing is deleted with the sub-task.
--
-- Additive and idempotent: one nullable column, no backfill. task_attachments
-- already has its tenant_isolation policy; a new column needs nothing more.
ALTER TABLE task_attachments ADD COLUMN IF NOT EXISTS sub_task_id text;
