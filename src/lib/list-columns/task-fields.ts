/**
 * Fields a person can ADD as a column on the Tasks list. Most are the Tasks
 * export's own columns (lib/export/modules/work.ts), so a column on screen and
 * the same field in the file never differ; the rest are below. All of it is
 * static SQL over the export's FROM (`tasks`, `au` the assignee, `ti` the
 * client, `tl` the lead) — a key a cookie names that is not offered is dropped.
 *
 * A client or lead the viewer may not see keeps its task and blanks these, as
 * the list does; a field the firm's licence hides is not offered.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { tasksExport } from "@/lib/export/modules/work";
import { exportableColumns, maskedColumn } from "@/lib/export/run";
import { dt, showDay, userName } from "@/lib/export/helpers";
import type { ExportColumn } from "@/lib/export/types";
import { formatDate, formatMoneyFull } from "@/lib/format";
import { isDateOnlyDue } from "@/lib/tasks/due";
import type { ExtraFieldDef } from "./types";

/** Export fields the list already draws as its own columns. */
const BUILT_IN = new Set(["title", "priority", "due", "assignee", "client", "lead"]);

const list = sql`(CASE WHEN jsonb_typeof(tasks.meta->'checklist') = 'array' THEN tasks.meta->'checklist' ELSE '[]'::jsonb END)`;

const client = (key: string, label: string, expr: ReturnType<typeof sql>, more: Partial<ExportColumn> = {}): ExportColumn =>
  ({ key, label, group: "Client / lead", sql: expr, mask: "client", ...more });

/** What the list offers beyond the export. */
const OWN: ExportColumn[] = [
  // The due date in full; a time only where one was chosen (formatted below).
  { key: "due_date", label: "Due date", group: "Dates", sql: sql`tasks.due_at`, kind: "date" },
  { key: "collaborators", label: "Collaborators", group: "People", sql: sql`(SELECT string_agg(u_.name, ', ' ORDER BY u_.name) FROM users u_ WHERE u_.tenant_id = tasks.tenant_id AND tasks.collaborator_ids ? u_.id::text)` },
  { key: "sub_tasks", label: "Sub-tasks done", group: "Task", sql: sql`(SELECT CASE WHEN count(*) > 0 THEN count(*) FILTER (WHERE x->>'done' = 'true') || ' of ' || count(*) END FROM jsonb_array_elements(${list}) x)` },
  { key: "attachments", label: "Attachments", group: "Task", sql: sql`(SELECT NULLIF(count(*), 0) FROM task_attachments a_ WHERE a_.task_id = tasks.id AND a_.deleted_at IS NULL)`, kind: "number" },
  client("client_phone", "Client mobile", sql`ti.phone`, { pii: "phone" }),
  client("client_email", "Client email", sql`ti.email`, { pii: "email" }),
  client("client_city", "Client city", sql`ti.address->>'city'`, { pii: "address" }),
  client("client_category", "Client category", sql`ti.client_category`),
  client("client_family", "Family", sql`(SELECT f_.family_name FROM families f_ WHERE f_.id = ti.family_id)`),
  client("client_branch", "Branch", sql`(SELECT b_.name FROM branches b_ WHERE b_.id = ti.branch_id)`),
  client("client_rm", "Client's relationship manager", userName(sql`ti.rm_id`)),
  { key: "lead_phone", label: "Lead mobile", group: "Client / lead", sql: sql`tl.phone`, mask: "lead", pii: "phone" },
  { key: "lead_stage", label: "Lead stage", group: "Client / lead", sql: sql`initcap(replace(tl.stage, '_', ' '))`, mask: "lead" },
];

/** A task made before entry times were kept still has its entry day. */
const ENTRY = sql`COALESCE(${dt(sql`tasks.entry_at`)}, to_char(tasks.entry_date, 'YYYY-MM-DD'))`;

const moduleForList = {
  ...tasksExport,
  columns: [
    ...tasksExport.columns.filter((c) => !BUILT_IN.has(c.key)).map((c) => (c.key === "entry" ? { ...c, sql: ENTRY } : c)),
    ...OWN,
  ],
};

/** The fields this viewer may add. */
export async function taskExtraColumns(session: SessionUser): Promise<ExportColumn[]> {
  return exportableColumns(session, moduleForList);
}

export const taskExtraOptions = (columns: ExportColumn[]): ExtraFieldDef[] =>
  columns.map(({ key, label, group }) => ({ key, label, group }));

/** One value as the list shows it; "" leaves the cell empty. */
export function taskFieldText(v: unknown, c: Pick<ExportColumn, "key" | "kind">): string {
  if (v == null || v === "") return "";
  if (c.key === "due_date") {
    const d = new Date(v as string);
    if (Number.isNaN(d.getTime())) return "";
    return isDateOnlyDue(d) ? formatDate(d, "date") : `${formatDate(d, "date")}, ${formatDate(d, "time")}`;
  }
  if (c.kind === "money") return formatMoneyFull(v as string);
  if (c.kind === "bool") return v === true || v === "t" || v === "true" ? "Yes" : "No";
  const text = String(v);
  // "2026-12-31 15:00", India time already (lib/export/helpers `dt`).
  const at = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}):(\d{2}))?$/.exec(text);
  if (!at) return text;
  if (at[2] == null) return showDay(at[1]);
  const h = Number(at[2]);
  return `${showDay(at[1])}, ${h % 12 || 12}:${at[3]} ${h < 12 ? "AM" : "PM"}`;
}

/** Values of the chosen fields for the tasks on the page: `{ [taskId]: { [fieldKey]: text } }`. */
export async function loadTaskExtra(
  tx: Tx,
  session: SessionUser,
  ids: string[],
  keys: string[],
  columns: ExportColumn[],
): Promise<Record<string, Record<string, string>>> {
  const picked = columns.filter((c) => keys.includes(c.key));
  if (!ids.length || !picked.length) return {};
  const masks = picked.some((c) => c.mask) ? await tasksExport.masks!(tx, session) : {};
  const select = sql.join(picked.map((c, i) => sql`${maskedColumn(c, masks)} AS ${sql.raw(`"c${i}"`)}`), sql`, `);
  const res = await tx.execute(sql`
    SELECT tasks.id AS id, ${select}
      FROM ${tasksExport.from}
     WHERE tasks.tenant_id = ${session.tenantId}::uuid
       AND tasks.id IN (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})
  `);
  const out: Record<string, Record<string, string>> = {};
  for (const r of res.rows as Array<Record<string, unknown>>) {
    const o: Record<string, string> = {};
    picked.forEach((c, i) => {
      const text = taskFieldText(r[`c${i}`], c);
      if (text) o[c.key] = text;
    });
    out[String(r.id)] = o;
  }
  return out;
}
