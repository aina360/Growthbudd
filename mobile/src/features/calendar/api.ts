/**
 * Calendar data — GET /api/calendar?month=YYYY-MM (reuses getCalendarItems, same
 * as web). Returns dated items (tasks, meetings, reviews, follow-ups, birthdays,
 * renewals…) for the month, scoped to the viewer's book.
 */

import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { arr, idStr, isObj, str, type Obj } from "../work/coerce";

export interface CalendarItem {
  id: string;
  kind: string;
  date: string; // YYYY-MM-DD
  at: string | null; // ISO datetime, or null = all-day
  title: string;
  href: string;
  subjectType?: "investor" | "lead";
  subjectId?: string;
  avatarUrl?: string | null;
}

export interface CalendarFeed {
  month: string;
  monthLabel: string;
  from: string;
  to: string;
  items: CalendarItem[];
}

export function useCalendar(month: string) {
  return useQuery({
    queryKey: ["calendar", month],
    queryFn: () => api.get<CalendarFeed>("/api/calendar", { month }),
    select: normalizeCalendarFeed,
    staleTime: 60_000,
  });
}

/**
 * Items safe to place and render: a date is its YYYY-MM-DD (an ISO timestamp is
 * cut to its day), and an item with no id, kind or date is dropped — it could
 * not be placed on a day anyway. Pure.
 */
export function normalizeCalendarFeed(raw: unknown): CalendarFeed {
  const r: Obj = isObj(raw) ? raw : {};
  const seen = new Set<string>();
  const items: CalendarItem[] = [];
  for (const it of arr(r.items)) {
    if (!isObj(it)) continue;
    const id = idStr(it.id), kind = str(it.kind), day = /^\d{4}-\d{2}-\d{2}/.exec(str(it.date) ?? "")?.[0];
    if (!id || !kind || !day || seen.has(id)) continue;
    seen.add(id);
    const subjectType = it.subjectType === "investor" || it.subjectType === "lead" ? it.subjectType : undefined;
    items.push({
      ...it,
      id, kind, date: day,
      at: str(it.at),
      title: str(it.title) ?? "—",
      href: str(it.href) ?? "",
      subjectType,
      subjectId: idStr(it.subjectId) ?? undefined,
      avatarUrl: str(it.avatarUrl),
    });
  }
  return { ...r, month: str(r.month) ?? "", monthLabel: str(r.monthLabel) ?? "", from: str(r.from) ?? "", to: str(r.to) ?? "", items };
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function currentMonth(): string {
  // Avoid argless Date in shared code paths is fine here (client runtime).
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** The 7 kinds getCalendarItems produces — mirrors the web InteractiveCalendar
 *  KIND_META (label + icon + colour). Drives the filter legend + day dots.
 *  A kind missing here is dropped from the calendar: "meeting" (the Meetings
 *  module, including ones I attend) was, so no meeting ever showed. */
export const CALENDAR_KINDS: { value: string; label: string; icon: string; color: string }[] = [
  { value: "meeting", label: "Meeting", icon: "video", color: "#0891B2" },
  { value: "task", label: "Task", icon: "check-square", color: "#D97706" },
  { value: "follow_up", label: "Follow-up", icon: "phone-call", color: "#2563EB" },
  { value: "review", label: "Review", icon: "users", color: "#7C3AED" },
  { value: "sip", label: "SIP", icon: "repeat", color: "#16A34A" },
  { value: "campaign", label: "Campaign", icon: "send", color: "#DB2777" },
  { value: "compliance", label: "Compliance", icon: "shield", color: "#E11D48" },
];
export const kindLabel = (k: string) => CALENDAR_KINDS.find((x) => x.value === k)?.label ?? String(k ?? "").replace(/_/g, " ");

const KIND_ICON: Record<string, string> = {
  task: "check-square",
  meeting: "video",
  review: "users",
  review_meeting: "users",
  follow_up: "phone-call",
  birthday: "gift",
  anniversary: "gift",
  renewal: "shield",
  kyc: "shield",
  compliance: "shield",
  campaign: "send",
  sip: "repeat",
};
export const kindIcon = (k: string) => KIND_ICON[k] ?? "calendar";

const KIND_COLOR: Record<string, string> = {
  task: "#D97706",
  meeting: "#7C3AED",
  review_meeting: "#7C3AED",
  review: "#7C3AED",
  follow_up: "#2563EB",
  birthday: "#DB2777",
  anniversary: "#DB2777",
  renewal: "#16A34A",
  sip: "#16A34A",
  campaign: "#DB2777",
  compliance: "#E11D48",
};
/** The legend's colour first, so a kind's dot, chip and row all match (meeting was cyan in the legend, violet on the day). */
export const kindColor = (k: string) => CALENDAR_KINDS.find((x) => x.value === k)?.color ?? KIND_COLOR[k] ?? "#64748B";

/**
 * Where an item opens in the app. The feed's links are the web's: a task links
 * to the whole task list and a client meeting to the client, so the row's own
 * id (`task-<uuid>`, `meeting-<uuid>`) opens the record itself. Compliance
 * expiries pointed at the Compliance Center, which the firm removed: a client's
 * KYC opens the client, an ARN / NISM expiry opens nothing.
 */
export function calendarItemRoute(it: Pick<CalendarItem, "id" | "kind" | "href" | "subjectType" | "subjectId">, toMobileRoute: (href: string) => string | null): string | null {
  const own = (prefix: string) => (it.id.startsWith(prefix) ? it.id.slice(prefix.length) : "");
  if (it.kind === "task" && own("task-")) return `/m/tasks/${own("task-")}`;
  if (it.kind === "meeting" && own("meeting-")) return `/m/review-meetings/${own("meeting-")}`;
  if (it.kind === "compliance") return own("compliance-kyc-") ? `/m/investors/${own("compliance-kyc-")}` : null;
  if (it.kind === "sip" && it.subjectType === "investor" && it.subjectId) return `/m/investors/${it.subjectId}`;
  return toMobileRoute(it.href);
}
