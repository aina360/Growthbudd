/**
 * Home's "My day" card — GET /api/mobile/day-summary?date= (one India day, in
 * the viewer's scope). A server without that route (before its deploy) gets a
 * fallback from the routes it already has: the day's plan (/api/dashboard/
 * my-day) for open meetings, tasks due and follow-ups, and the leads list's
 * created-date filter for new leads. What only the new route can count
 * (completed tasks / meetings, calls) is then unknown — "—", never 0.
 */
import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "../../api/client";
import { arr } from "../../lib/format";

export type DayKey = "yesterday" | "today" | "tomorrow";

export interface DaySummary {
  date: string;
  tasks: { completed: number | null; pending: number | null; overdue: number | null };
  meetings: { scheduled: number | null; completed: number | null; due: number | null };
  leads: { new: number | null; followups: number | null };
  calls: { logged: number | null };
  /** False when built from the older routes. */
  complete: boolean;
}

/** India date for a day offset from today. */
export function indiaDate(offsetDays = 0, now = Date.now()): string {
  return new Date(now + 330 * 60_000 + offsetDays * 864e5).toISOString().slice(0, 10);
}
export const DAY_OFFSET: Record<DayKey, number> = { yesterday: -1, today: 0, tomorrow: 1 };

const n = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

export function normalizeDaySummary(r: any, date: string): DaySummary {
  return {
    date: typeof r?.date === "string" ? r.date : date,
    tasks: { completed: n(r?.tasks?.completed), pending: n(r?.tasks?.pending), overdue: n(r?.tasks?.overdue) },
    meetings: { scheduled: n(r?.meetings?.scheduled), completed: n(r?.meetings?.completed), due: n(r?.meetings?.due) },
    leads: { new: n(r?.leads?.new), followups: n(r?.leads?.followups) },
    calls: { logged: n(r?.calls?.logged) },
    complete: true,
  };
}

async function fallback(date: string, isToday: boolean): Promise<DaySummary> {
  const [day, leads] = await Promise.all([
    api.get<any>("/api/dashboard/my-day", { date }).catch(() => null),
    api.get<any>("/api/leads", { created_from: date, created_to: date, limit: "1" }).catch(() => null),
  ]);
  const tasks = arr(day?.tasks);
  const followups = arr(day?.followups);
  const meetings = arr(day?.meetings);
  return {
    date,
    tasks: {
      completed: null,
      pending: day ? tasks.filter((t: any) => !t?.overdue).length : null,
      overdue: day && isToday ? tasks.filter((t: any) => t?.overdue).length : null,
    },
    meetings: { scheduled: null, completed: null, due: day ? meetings.length : null },
    leads: { new: n(leads?.total), followups: day ? followups.filter((f: any) => !f?.overdue).length : null },
    calls: { logged: null },
    complete: false,
  };
}

export function useDaySummary(day: DayKey) {
  const date = indiaDate(DAY_OFFSET[day]);
  return useQuery({
    queryKey: ["day-summary", date],
    queryFn: async () => {
      try {
        return normalizeDaySummary(await api.get<any>("/api/mobile/day-summary", { date }), date);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return fallback(date, day === "today");
        throw e;
      }
    },
    staleTime: 60_000,
  });
}
