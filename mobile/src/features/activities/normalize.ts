/**
 * Activity payloads made safe to render. /api/activities is raw SQL (counts and
 * durations can arrive as text) and an entry from an import may lack its kind,
 * time or subject. Pure and idempotent.
 */

import { arr, idStr, isObj, num, oneOf, str, type Obj } from "../work/coerce";
import type { Activity, ActivityStats } from "./api";

const TEXT = ["subject_name", "subject_phone", "kind", "direction", "status", "subject", "notes", "occurred_at", "location_label",
  "next_followup_at", "owner_name"] as const;

export function normalizeActivity(raw: unknown): Activity {
  const a: Obj = isObj(raw) ? raw : {};
  const out: Obj = { ...a, id: idStr(a.id) ?? "" };
  for (const k of TEXT) out[k] = str(a[k]);
  out.subject_type = oneOf(a.subject_type, ["investor", "lead", "family"] as const);
  out.subject_id = idStr(a.subject_id);
  out.owner_user_id = idStr(a.owner_user_id);
  const d = num(a.duration_sec);
  out.duration_sec = d != null && d >= 0 ? Math.round(d) : null;
  return out as Activity;
}

export function normalizeActivities(v: unknown): Activity[] {
  return arr(v).map(normalizeActivity).filter((a) => a.id);
}

/** Counts the server did not send are unknown (null), never zero. */
export function normalizeActivityStats(v: unknown): { total: number | null; calls_today: number | null; visits_week: number | null; followups_due: number | null } | null {
  if (!isObj(v)) return null;
  return { total: num(v.total), calls_today: num(v.calls_today), visits_week: num(v.visits_week), followups_due: num(v.followups_due) };
}

export function normalizeActivityList(raw: unknown): { activities: Activity[]; stats: ActivityStats | null } {
  const r: Obj = isObj(raw) ? raw : {};
  return { ...r, activities: normalizeActivities(r.activities), stats: normalizeActivityStats(r.stats) as ActivityStats | null };
}
