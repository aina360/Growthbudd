/** Team today (GET /api/mobile/team-today) — one row per person on my team. */
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { arr } from "../../lib/format";

export interface TeamRow { id: string; name: string; clockedIn: string | null; calls: number; meetings: number; met: number; overdue: number; leads: number }
export interface TeamToday {
  scope: "firm" | "branch" | "team";
  people: TeamRow[];
  totals: { people: number; clockedIn: number; calls: number; meetings: number; met: number; overdue: number; leads: number };
}

export type TeamSort = "overdue" | "calls" | "name";
/** Who needs a nudge first: most overdue, or fewest calls, or by name. */
export function sortTeam(rows: TeamRow[], by: TeamSort): TeamRow[] {
  const r = [...rows];
  if (by === "overdue") r.sort((a, b) => b.overdue - a.overdue || a.name.localeCompare(b.name));
  else if (by === "calls") r.sort((a, b) => a.calls - b.calls || a.name.localeCompare(b.name));
  else r.sort((a, b) => a.name.localeCompare(b.name));
  return r;
}

export function useTeamToday(enabled = true) {
  return useQuery({
    queryKey: ["team-today"],
    enabled,
    queryFn: () => api.get<any>("/api/mobile/team-today"),
    select: (d): TeamToday => ({
      scope: d?.scope ?? "team",
      people: arr<any>(d?.people).map((p) => ({
        id: String(p.id), name: String(p.name ?? "—"), clockedIn: p.clockedIn ?? null,
        calls: Number(p.calls) || 0, meetings: Number(p.meetings) || 0, met: Number(p.met) || 0, overdue: Number(p.overdue) || 0, leads: Number(p.leads) || 0,
      })),
      totals: { people: 0, clockedIn: 0, calls: 0, meetings: 0, met: 0, overdue: 0, leads: 0, ...(d?.totals ?? {}) },
    }),
    staleTime: 60_000,
  });
}
