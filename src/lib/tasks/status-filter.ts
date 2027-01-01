/**
 * The Status choices of the Tasks filters (the list's Filters and the Advanced filter) where a firm
 * has the work steps on every task (`taskAllWorkStatus`, We Care, 2027-01-01): the same ones a task's
 * Status box offers (lib/tasks/status-choices). A plain status (Completed, Cancelled, and open /
 * in_progress / blocked on an old link) still matches the task's own status, so a dashboard link
 * means what it meant; a step matches the tasks whose box reads it. Every value is checked against
 * a fixed list before it reaches SQL. Pure; safe on both sides.
 */
import { taskCategorySql } from "./category-sql";
import { statusBoxOf } from "./status-choices";
import { WORK_STATUSES } from "./work-status";

const PLAIN = ["open", "in_progress", "blocked", "completed", "cancelled"];
export const TASK_STEP_VALUES: string[] = WORK_STATUSES.map((w) => w.key);

export const TASK_STATUS_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  ...WORK_STATUSES.map((w) => ({ value: w.key as string, label: w.label as string })),
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

/** A plain status in the words of a firm with the steps on every task (the board's columns): what the
 *  Status box reads for it, so open is Started and in progress is In Process. */
export function boardStatusLabel(status: string): string {
  const box = statusBoxOf({ status }, "all");
  return box.options.find((o) => o.value === box.value)?.label ?? status;
}

export const hasStepValue = (values: readonly string[]) => values.some((v) => TASK_STEP_VALUES.includes(v));

const GROUP = { open: "active", in_progress: "active", blocked: "active", completed: "done", cancelled: "closed" } as const;

/**
 * The step the Status box of a row reads, or NULL when it reads a plain status. The SQL twin of
 * `workStatusOf` (Financial tasks) and `stepShown` (the rest), held to them by
 * tests/task-status-filter.test.ts.
 */
function shownStepSql(a: string): string {
  const cases = (pairs: Array<[string, string]>) => pairs.map(([k, v]) => `WHEN '${k}' THEN '${v}'`).join(" ");
  const picked = `(CASE ${a}.meta->>'workStatus' ${cases(WORK_STATUSES.map((w) => [w.key, w.key]))} END)`;
  const zoho = `(CASE lower(btrim(${a}.meta->>'zohoStatus')) ${cases(WORK_STATUSES.map((w) => [w.label.toLowerCase(), w.key]))} END)`;
  const group = (col: string) => `(CASE ${col} ${cases(Object.entries(GROUP))} END)`;
  const groupOfStep = (step: string) => `(CASE ${step} ${cases(WORK_STATUSES.map((w) => [w.key, GROUP[w.status]]))} END)`;
  const statusOfStep = (step: string) => `(CASE ${step} ${cases(WORK_STATUSES.map((w) => [w.key, w.status]))} END)`;
  const agrees = (step: string) => `(CASE WHEN ${groupOfStep(step)} = ${group(`${a}.status`)} THEN ${step} END)`;

  const financial = `(${taskCategorySql(`${a}.type`)} = 'Financial' OR lower(btrim(COALESCE(${a}.meta->>'zohoType', ''))) = 'financial')`;
  const onFinancial = `COALESCE(${agrees(picked)}, ${agrees(zoho)}, CASE ${a}.status WHEN 'completed' THEN NULL WHEN 'cancelled' THEN 'not_solved' WHEN 'open' THEN 'started' ELSE 'in_process' END)`;
  // A plain status picked since (workStatus "") means Zoho's word is not read again.
  const step = `(CASE WHEN jsonb_typeof(${a}.meta->'workStatus') = 'string' THEN ${picked} ELSE ${zoho} END)`;
  const onOther = `COALESCE(CASE WHEN ${statusOfStep(step)} = ${a}.status THEN ${step} END, CASE ${a}.status WHEN 'open' THEN 'started' WHEN 'in_progress' THEN 'in_process' END)`;
  return `(CASE WHEN ${financial} THEN ${onFinancial} ELSE ${onOther} END)`;
}

/** SQL true for a task matching any of the picked values. `alias` names the tasks table in the query. */
export function taskStatusMatchSql(values: readonly string[], alias: string): string {
  const list = (xs: string[]) => xs.map((x) => `'${x}'`).join(", ");
  const plain = PLAIN.filter((p) => values.includes(p));
  const steps = TASK_STEP_VALUES.filter((s) => values.includes(s));
  const parts = [
    ...(plain.length ? [`${alias}.status IN (${list(plain)})`] : []),
    ...(steps.length ? [`COALESCE(${shownStepSql(alias)} IN (${list(steps)}), FALSE)`] : []),
  ];
  return parts.length ? `(${parts.join(" OR ")})` : "FALSE";
}
