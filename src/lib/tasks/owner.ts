/**
 * Task owner — who the task is FROM (We Care, 2026-12-16; flag `taskOwnerPicker`).
 *
 * The owner is the task's `created_by_id`: the person the CRM already treats as
 * "assigned by" (the Tasks list's Assigned by, the "Assigned by me" view, the
 * creator's status notifications and approvals, Zoho's Owner on write-back).
 * The New task form and the task page let the team pick it, so a task someone
 * asked for in person can be entered on their behalf and still read as theirs.
 * Who actually keyed it is kept in meta.enteredById and in the audit trail.
 *
 * Left blank, the owner is whoever is entering the task — as before. Plain
 * module, safe on both sides; the server check is in owner-server.ts.
 */

export const TASK_OWNER_FLAG = "taskOwnerPicker";
