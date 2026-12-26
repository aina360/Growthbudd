/**
 * Task MIS — the reading (server only). What the viewer sees is what their
 * Tasks list shows them (taskScopeSql); the report filters only narrow it.
 *
 * Received = the task's entry date in the period; Completed = finished in the
 * period, whenever it came in; Open and Overdue are as of now. The amount is
 * that of the completed. A task with several requests counts once in every
 * table except By request and By platform, which count its rows.
 */
import { sql, type SQL } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { taskScopeSql } from "@/lib/tasks/scope";
import { TASK_TODAY_START, dueEndSql } from "@/lib/tasks/due-sql";
import { TASK_CATEGORY_NAME, taskCategorySql } from "@/lib/tasks/category-sql";
import type { TaskCategory } from "@/lib/tasks/request-types";
import type { MisMonth, MisRow } from "./task-mis-core";

export type MisFilters = { from: Date; to: Date | null; category: TaskCategory | null; rmId: string | null; branchId: string | null };

const CATEGORY = sql.raw(taskCategorySql("t.type"));
const ENTERED = sql`COALESCE(t.entry_at, t.created_at)`;
const OPEN = sql`t.status IN ('open', 'in_progress', 'blocked')`;
const DONE = sql`(t.status = 'completed' AND t.completed_at IS NOT NULL)`;
/** Money kept in JSON: a number, or nothing. */
const money = (v: SQL) => sql`(CASE WHEN ${v} ~ '^[0-9]+([.][0-9]+)?$' THEN (${v})::numeric ELSE 0 END)`;

async function where(tx: any, session: SessionUser, f: MisFilters): Promise<SQL> {
  return sql`t.tenant_id = ${session.tenantId}::uuid AND t.deleted_at IS NULL AND ${await taskScopeSql(tx, session, "t")}
    ${f.category ? sql`AND ${CATEGORY} = ${TASK_CATEGORY_NAME[f.category]}` : sql``}
    ${f.rmId ? sql`AND t.assignee_id = ${f.rmId}::uuid` : sql``}
    ${f.branchId ? sql`AND EXISTS (SELECT 1 FROM users bu WHERE bu.id = t.assignee_id AND bu.branch_id = ${f.branchId}::uuid)` : sql``}`;
}

const COUNTS = sql`
  count(*) FILTER (WHERE is_new)::int AS received,
  count(*) FILTER (WHERE is_done)::int AS completed,
  count(*) FILTER (WHERE is_done AND due_at IS NOT NULL)::int AS with_due,
  count(*) FILTER (WHERE is_done AND due_at IS NOT NULL AND completed_at < due_end)::int AS on_time,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY took) FILTER (WHERE is_done) AS days,
  count(*) FILTER (WHERE is_open)::int AS open,
  count(*) FILTER (WHERE is_open AND due_at < ${TASK_TODAY_START})::int AS overdue,
  COALESCE(sum(amount) FILTER (WHERE is_done), 0)::float8 AS amount`;

export async function loadTaskMis(tx: any, session: SessionUser, f: MisFilters): Promise<MisRow[]> {
  const within = (col: SQL) => sql`(${col} >= ${f.from.toISOString()}::timestamptz${f.to ? sql` AND ${col} < ${f.to.toISOString()}::timestamptz` : sql``})`;
  const res = await tx.execute(sql`
    WITH base AS MATERIALIZED (
      SELECT t.id, t.type, ${CATEGORY} AS category, t.assignee_id, t.due_at, t.completed_at, t.meta -> 'request' AS request,
             ${dueEndSql(sql`t.due_at`)} AS due_end,
             ${within(ENTERED)} AS is_new, (${DONE} AND ${within(sql`t.completed_at`)}) AS is_done, ${OPEN} AS is_open,
             GREATEST(0, EXTRACT(EPOCH FROM t.completed_at - ${ENTERED}) / 86400.0)::float8 AS took,
             ${money(sql`(t.meta ->> 'boValue')`)} AS amount
        FROM tasks t
       WHERE ${await where(tx, session, f)}
         AND (${within(ENTERED)} OR (${DONE} AND ${within(sql`t.completed_at`)}) OR ${OPEN})
    ), lines AS (
      SELECT b.is_new, b.is_done, b.is_open, b.due_at, b.due_end, b.completed_at, b.took, b.category,
             COALESCE(NULLIF(l ->> 'requestKey', ''), b.type) AS request_key, NULLIF(btrim(l ->> 'platform'), '') AS platform,
             CASE WHEN l IS NULL THEN b.amount ELSE ${money(sql`(l ->> 'amount')`)} END AS amount
        FROM base b
        LEFT JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(b.request -> 'lines') = 'array' THEN b.request -> 'lines' ELSE '[]'::jsonb END) l ON TRUE
    )
    SELECT 'total' AS dim, NULL::text AS id, NULL::text AS name, ${COUNTS} FROM base
    UNION ALL SELECT 'type', category, category, ${COUNTS} FROM base GROUP BY category
    UNION ALL SELECT 'request', request_key, NULL, ${COUNTS} FROM lines GROUP BY request_key
    UNION ALL SELECT 'person', u.id::text, u.name, ${COUNTS} FROM base LEFT JOIN users u ON u.id = base.assignee_id GROUP BY u.id, u.name
    UNION ALL SELECT 'branch', br.id::text, br.name, ${COUNTS} FROM base LEFT JOIN users u ON u.id = base.assignee_id LEFT JOIN branches br ON br.id = u.branch_id GROUP BY br.id, br.name
    UNION ALL SELECT 'platform', platform, platform, ${COUNTS} FROM lines WHERE category = 'Financial' GROUP BY platform
  `);
  return res.rows as MisRow[];
}

/** The last twelve months, whatever the period: received, completed and the amount completed. */
export async function loadTaskMisMonths(tx: any, session: SessionUser, f: MisFilters): Promise<MisMonth[]> {
  const month = (col: SQL) => sql`to_char(${col} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM')`;
  const since = sql`((date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') - interval '11 months') AT TIME ZONE 'Asia/Kolkata')`;
  const scope = await where(tx, session, f);
  const res = await tx.execute(sql`
    SELECT month, sum(r)::int AS received, sum(c)::int AS completed, sum(a)::float8 AS amount FROM (
      SELECT ${month(ENTERED)} AS month, 1 AS r, 0 AS c, 0::numeric AS a FROM tasks t WHERE ${scope} AND ${ENTERED} >= ${since} AND ${ENTERED} <= now()
      UNION ALL
      SELECT ${month(sql`t.completed_at`)}, 0, 1, ${money(sql`(t.meta ->> 'boValue')`)} FROM tasks t WHERE ${scope} AND ${DONE} AND t.completed_at >= ${since}
    ) x GROUP BY month ORDER BY month
  `);
  return res.rows as MisMonth[];
}
