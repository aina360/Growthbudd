/**
 * The app Home's "My day" tiles: one rule per tile, used by the count
 * (/api/mobile/day-summary) and by the list the tile opens (?my_day=<tile>:<date>
 * on the leads, tasks, meetings and activities lists). A tile that counted by
 * its own rule and opened the whole list read "0" above five leads.
 *
 * Tasks, leads and calls are the VIEWER'S OWN work on ONE India day. Meetings are
 * the ones the person sees in the Meetings list (2027-01-02: an owner read "Meetings
 * due 0" above a list with three overdue), and the overdue ones are the list's own
 * Overdue chip: still open and already past, whichever day they were for.
 */

import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { WCFW_PIPELINE_STAGE_VALUES } from "@/lib/blueprints/wcfw-flow";
import { leadFlowOf } from "@/lib/blueprints/wcfw-flow-server";
import { LEAD_PIPELINE_STAGE_VALUES } from "@/lib/leads/stages";
import { mobileMeetingScope } from "@/lib/mobile/access";
import { meetingScopeSql } from "@/lib/review-meetings/scope";
import { worksOnSql } from "@/lib/tasks/collaborators-sql";
import { OWN_STEP_FLAG } from "@/lib/tasks/own-step";
import { stepToMeSql } from "@/lib/tasks/own-step-server";

export const DAY_TILES = [
  "tasks_completed", "tasks_pending", "tasks_overdue",
  "meetings_scheduled", "meetings_completed", "meetings_due", "meetings_overdue",
  "leads_new", "leads_followups", "calls_logged",
] as const;
export type DayTile = (typeof DAY_TILES)[number];
export type DayModule = "tasks" | "meetings" | "leads" | "calls";

export function isDay(s: string): boolean {
  return /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s) && !isNaN(new Date(s).getTime());
}

/** "leads_followups:2026-12-31" for this module's list, or null for anything else. */
export function parseDayTile(raw: string | null, module: DayModule): { tile: DayTile; date: string } | null {
  const [tile, date = ""] = (raw ?? "").split(":");
  if (!tile.startsWith(`${module}_`) || !(DAY_TILES as readonly string[]).includes(tile) || !isDay(date)) return null;
  return { tile: tile as DayTile, date };
}

/** The rows a tile counts, over its table under `alias`. The tenant is the caller's own condition. */
export async function dayTileSql(tx: Tx, session: SessionUser, tile: DayTile, date: string, alias: string): Promise<SQL> {
  const uid = session.userId;
  const c = (name: string) => sql.raw(`${alias}.${name}`);
  const start = sql`((${date}::date)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
  const end = sql`((${date}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
  const on = (name: string) => sql`${c(name)} >= ${start} AND ${c(name)} < ${end}`;
  const open = sql`${c("status")} IN ('open','in_progress','blocked')`;

  if (tile.startsWith("tasks_")) {
    const ownStep = (await loadTenantLicense(session.tenantId)).featureFlags?.[OWN_STEP_FLAG] === true;
    const mine = sql`(${worksOnSql(uid, alias)} OR ${stepToMeSql(ownStep, c("meta"), c("status"), uid)}) AND ${c("deleted_at")} IS NULL`;
    if (tile === "tasks_completed") return sql`(${mine} AND ${c("status")} = 'completed' AND ${on("completed_at")})`;
    if (tile === "tasks_overdue") return sql`(${mine} AND ${open} AND ${c("due_at")} < ${start})`;
    return sql`(${mine} AND ${open} AND ${on("due_at")})`;
  }
  if (tile.startsWith("meetings_")) {
    const seen = sql`${mobileMeetingScope(session, alias)} AND ${await meetingScopeSql(tx, session, alias)}`;
    const toHold = sql`${c("status")} IN ('scheduled','confirmed','in_progress')`;
    if (tile === "meetings_overdue") return sql`(${seen} AND ${toHold} AND ${c("meeting_date")} < now() AND ${c("meeting_date")} < ${end})`;
    if (tile === "meetings_completed") return sql`(${seen} AND ${on("meeting_date")} AND ${c("status")} = 'completed')`;
    // Today: what is still to come. One whose time has passed is overdue, and counted there.
    if (tile === "meetings_due") return sql`(${seen} AND ${on("meeting_date")} AND ${toHold} AND (now() >= ${end} OR ${c("meeting_date")} >= now()))`;
    return sql`(${seen} AND ${on("meeting_date")} AND ${c("status")} <> 'cancelled')`;
  }
  if (tile.startsWith("leads_")) {
    // Only what the Leads module shows, so the count is never of a lead its list leaves out.
    const shown = (await leadFlowOf(tx, session.tenantId)) === "wcfw" ? WCFW_PIPELINE_STAGE_VALUES : LEAD_PIPELINE_STAGE_VALUES;
    const mine = sql`${c("owner_id")} = ${uid}::uuid AND ${c("lost_reason")} IS DISTINCT FROM '__deleted__'
      AND ${c("converted_investor_id")} IS NULL AND ${c("stage")} IN (${sql.join(shown.map((s) => sql`${s}`), sql`, `)})`;
    if (tile === "leads_new") return sql`(${mine} AND ${on("created_at")})`;
    return sql`(${mine} AND ${c("converted_at")} IS NULL AND ${on("next_follow_up_at")}
      AND ${c("stage")} NOT IN ('lost','not_interested','not_qualified','converted','won','won_lead'))`;
  }
  return sql`(${c("owner_user_id")} = ${uid}::uuid AND ${c("kind")} = 'call' AND ${on("occurred_at")})`;
}
