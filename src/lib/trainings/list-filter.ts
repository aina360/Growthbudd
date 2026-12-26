/**
 * What the Trainings list shows under its tiles, search and filters — the ONE
 * definition, shared by the page, the headline figures and the export, so a
 * tile's number is the number of rows it opens. Columns are qualified with the
 * table name.
 */

import { sql, type SQL } from "drizzle-orm";
import { isUuid } from "@/lib/couriers/entry";
import { isRealDate } from "@/lib/visitors/entry";
import { istToday } from "@/lib/dates/ist-input";
import { fyStartOf } from "@/lib/dashboards/system/period";
import { advancedFilterConds } from "@/lib/filter/embed";
import { personVisible, trainingVisible, type TrainingScope } from "./access";
import {
  isTrainingView, REPEAT_WARN_DAYS, TRAINING_CATEGORIES, TRAINING_MODES, TRAINING_STATUSES, type TrainingView,
} from "./entry";

const T = sql.raw("team_trainings");

/** The India day a training is held. */
export const heldOn = sql`(${T}.starts_at AT TIME ZONE 'Asia/Kolkata')::date`;

/** When a completed, repeating training is due again; NULL once the next one exists. */
export const nextDue = sql`(CASE WHEN ${T}.status = 'completed' AND ${T}.repeat_months IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM team_trainings nx
                     WHERE nx.previous_id = ${T}.id AND nx.tenant_id = ${T}.tenant_id
                       AND nx.deleted_at IS NULL AND nx.status <> 'cancelled')
  THEN (${heldOn} + make_interval(months => ${T}.repeat_months))::date END)`;

/** The start of this financial year and today, India dates. */
export function fyToDate(now: Date = new Date()): { from: string; to: string } {
  const to = istToday(now);
  return { from: fyStartOf(to), to };
}

/** What each tile counts, and the rows its link opens. */
export function viewCondition(view: TrainingView, scope: TrainingScope, now: Date = new Date()): SQL {
  const { from, to } = fyToDate(now);
  switch (view) {
    case "upcoming":
      return sql`(${T}.status = 'planned' AND ${T}.starts_at > ${now.toISOString()}::timestamptz)`;
    case "unmarked":
      return sql`(${T}.status <> 'cancelled' AND ${T}.starts_at <= ${now.toISOString()}::timestamptz AND (${T}.status = 'planned'
        OR EXISTS (SELECT 1 FROM team_training_attendees um
                    WHERE um.training_id = ${T}.id AND um.attendance = 'invited' AND ${personVisible(scope, sql`um.user_id`)})))`;
    case "done": {
      // One's own record counts what they attended, not what was held without them.
      const mine = scope.kind === "self"
        ? sql` AND EXISTS (SELECT 1 FROM team_training_attendees dm WHERE dm.training_id = ${T}.id AND dm.user_id = ${scope.userId}::uuid AND dm.attendance = 'attended')`
        : sql``;
      return sql`(${T}.status = 'completed' AND ${heldOn} BETWEEN ${from}::date AND ${to}::date${mine})`;
    }
    case "due":
      return sql`(${nextDue} <= ${to}::date + ${REPEAT_WARN_DAYS}::int)`;
  }
}

/** Every training this person may see. */
export function trainingBase(tenantId: string, scope: TrainingScope): SQL[] {
  return [sql`${T}.tenant_id = ${tenantId}::uuid`, sql`${T}.deleted_at IS NULL`, trainingVisible(scope)];
}

const known = (raw: string | null, list: readonly { value: string }[]) =>
  (raw ?? "").split(",").filter((v) => list.some((o) => o.value === v));
const inList = (col: SQL, vals: string[]): SQL[] =>
  vals.length ? [sql`${col} IN (${sql.join(vals.map((v) => sql`${v}`), sql`, `)})`] : [];

export function trainingConditions(tenantId: string, scope: TrainingScope, params: URLSearchParams): SQL[] {
  const conds = trainingBase(tenantId, scope);

  const q = (params.get("q") ?? "").trim().slice(0, 100);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    conds.push(sql`(${T}.title ILIKE ${like} OR ${T}.trainer ILIKE ${like} OR ${T}.organisation ILIKE ${like}
      OR EXISTS (SELECT 1 FROM team_training_attendees sa JOIN users su ON su.id = sa.user_id
                  WHERE sa.training_id = ${T}.id AND su.name ILIKE ${like} AND ${personVisible(scope, sql`sa.user_id`)}))`);
  }
  conds.push(
    ...inList(sql`${T}.category`, known(params.get("category"), TRAINING_CATEGORIES)),
    ...inList(sql`${T}.mode`, known(params.get("mode"), TRAINING_MODES)),
    ...inList(sql`${T}.status`, known(params.get("status"), TRAINING_STATUSES)),
  );
  if (params.get("mandatory") === "1") conds.push(sql`${T}.is_mandatory`);

  const day = (v: string | null) => (v && isRealDate(v) ? v : "");
  let from = day(params.get("held_from"));
  let to = day(params.get("held_to"));
  if (from && to && from > to) [from, to] = [to, from];
  if (from) conds.push(sql`${heldOn} >= ${from}::date`);
  if (to) conds.push(sql`${heldOn} <= ${to}::date`);

  const person = params.get("person") ?? "";
  if (isUuid(person)) {
    conds.push(sql`EXISTS (SELECT 1 FROM team_training_attendees pa
      WHERE pa.training_id = ${T}.id AND pa.user_id = ${person}::uuid AND ${personVisible(scope, sql`pa.user_id`)})`);
  }

  const view = params.get("view");
  if (isTrainingView(view)) conds.push(viewCondition(view, scope));

  conds.push(...advancedFilterConds(params, "training", "team_trainings.id"));
  return conds;
}
