/**
 * Home dashboard data — GET /api/dashboard/home (the mobile JSON we added for
 * the role cockpits). KPI cards + a Today worklist of actionable counts.
 */

import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { arr, toNumber, toNumberOrNull } from "../../lib/format";

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
const obj = (v: unknown): Record<string, any> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {});

export interface Kpi {
  key: string;
  label: string;
  /** null = not known (e.g. no registrar data yet) — shown as "—", never ₹0. */
  value: number | null;
  format: "number" | "inr";
}

export interface WorklistItem {
  key: string;
  label: string;
  count: number;
  icon: string;
  tone: "danger" | "warning" | "info" | "success" | "neutral";
  href: string;
}

export interface DashboardHome {
  scope: "firm" | "branch" | "me";
  kpis: Kpi[];
  worklist: WorklistItem[];
}

/** Every list an array, every count a number, every row with the fields Home
 *  reads — whatever the server (or an older saved copy) sent. A KPI value the
 *  server did not send stays null ("—"), never 0. */
export function normalizeHome(raw: unknown): DashboardHome {
  const r = obj(raw);
  return {
    scope: r.scope === "firm" || r.scope === "branch" ? r.scope : "me",
    kpis: arr(r.kpis).filter((k) => k && typeof k === "object" && typeof k.key === "string").map((k: any) => ({
      key: k.key,
      label: str(k.label) ?? "",
      value: toNumberOrNull(k.value),
      format: k.format === "inr" ? "inr" : "number",
    })),
    worklist: arr(r.worklist).filter((w) => w && typeof w === "object" && typeof w.key === "string").map((w: any) => ({
      key: w.key,
      label: str(w.label) ?? "",
      count: toNumber(w.count),
      icon: str(w.icon) ?? "alert-circle",
      tone: ["danger", "warning", "info", "success", "neutral"].includes(w.tone) ? w.tone : "neutral",
      href: str(w.href) ?? "",
    })),
  };
}

export function useDashboardHome() {
  return useQuery({
    queryKey: ["dashboard-home"],
    queryFn: () => api.get<DashboardHome>("/api/dashboard/home"),
    select: normalizeHome,
    staleTime: 60_000,
  });
}

// ── "My Day" — the field salesperson's daily driver (actual items, not counts) ──
export interface DayMeeting {
  id: string;
  at: string | null;
  subject: string | null;
  meeting_type: string | null;
  meeting_mode: string | null;
  status: string | null;
  client_name: string | null;
  phone: string | null;
  investor_id: string | null;
  lead_id: string | null;
}
export interface DayFollowup { id: string; name: string | null; phone: string | null; stage: string | null; next_follow_up_at: string | null; overdue: boolean }
export interface DayTask { id: string; title: string | null; due_at: string | null; priority: string | null; overdue: boolean }
/** One day in the Home week strip — counts for the dots. */
export interface AgendaDay { date: string; meetings: number; followups: number; tasks: number }
export interface Touchpoint {
  id: string;
  name: string | null;
  phone: string | null;
  whatsapp_phone: string | null;
  at: string | null; // the dob / onboarded date
  kind: "birthday" | "anniversary";
  days_until: number;
  years: number | null;
}
export interface MyDay {
  scope: "firm" | "branch" | "me";
  date: string | null;
  meetings: DayMeeting[];
  followups: DayFollowup[];
  tasks: DayTask[];
  touchpoints: Touchpoint[];
  agenda: AgendaDay[];
  /** Every overdue task of mine — the rows stop at 50, this does not. Null on an older server. */
  overdueTasks: number | null;
}

const withId = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && (typeof (v as any).id === "string" || typeof (v as any).id === "number");

export function normalizeMyDay(raw: unknown): MyDay {
  const r = obj(raw);
  return {
    scope: r.scope === "firm" || r.scope === "branch" ? r.scope : "me",
    date: str(r.date),
    meetings: arr(r.meetings).filter(withId).map((m: any) => ({
      ...m, id: String(m.id), at: str(m.at), subject: str(m.subject), meeting_type: str(m.meeting_type), meeting_mode: str(m.meeting_mode),
      status: str(m.status), client_name: str(m.client_name), phone: str(m.phone), investor_id: str(m.investor_id), lead_id: str(m.lead_id),
    })),
    followups: arr(r.followups).filter(withId).map((f: any) => ({
      ...f, id: String(f.id), name: str(f.name), phone: str(f.phone), stage: str(f.stage), next_follow_up_at: str(f.next_follow_up_at), overdue: f.overdue === true,
    })),
    tasks: arr(r.tasks).filter(withId).map((t: any) => ({
      ...t, id: String(t.id), title: str(t.title), due_at: str(t.due_at), priority: str(t.priority), overdue: t.overdue === true,
    })),
    touchpoints: arr(r.touchpoints).filter(withId).map((t: any) => ({
      ...t, id: String(t.id), name: str(t.name), phone: str(t.phone), whatsapp_phone: str(t.whatsapp_phone), at: str(t.at),
      kind: t.kind === "anniversary" ? "anniversary" : "birthday", days_until: toNumber(t.days_until), years: toNumberOrNull(t.years),
    })),
    agenda: arr(r.agenda).filter((a: any) => a && typeof a.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(a.date)).map((a: any) => ({
      date: a.date.slice(0, 10), meetings: toNumber(a.meetings), followups: toNumber(a.followups), tasks: toNumber(a.tasks),
    })),
    overdueTasks: toNumberOrNull(r.overdueTasks),
  };
}

/** `date` = YYYY-MM-DD. Omit for today. */
export function useMyDay(date?: string) {
  return useQuery({
    queryKey: ["my-day", date ?? "today"],
    refetchInterval: 60_000,
    queryFn: () => api.get<MyDay>("/api/dashboard/my-day", date ? { date } : undefined),
    select: normalizeMyDay,
    staleTime: 60_000,
  });
}

/** Local YYYY-MM-DD (never toISOString — that shifts the day in IST). */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ── "My numbers" — targets vs achievement (same engine as the web scorecard) ──
export interface PerfKpi { key: string; label: string; actual: number; unit: "inr" | "count" | "pct"; score: number; weight: number; target?: number }
export interface PerfMember { userId: string; name: string; kraScore: number; band: "green" | "amber" | "red"; kpis: PerfKpi[] }
export interface MyPerformance {
  from: string;
  to: string;
  me: PerfMember | null;
  today: { calls: number; meetings: number; tasks: number };
  rank: number | null;
  outOf: number | null;
  leaderboard: { userId: string; name: string; kraScore: number; band: "green" | "amber" | "red" }[];
}

const BANDS = new Set(["green", "amber", "red"]);
const band = (v: unknown) => (BANDS.has(v as string) ? (v as "green" | "amber" | "red") : "amber");

export function normalizePerformance(raw: unknown): MyPerformance {
  const r = obj(raw);
  const m = r.me && typeof r.me === "object" ? (r.me as Record<string, any>) : null;
  const today = obj(r.today);
  return {
    from: str(r.from) ?? "",
    to: str(r.to) ?? "",
    me: m ? {
      userId: str(m.userId) ?? "",
      name: str(m.name) ?? "",
      kraScore: toNumber(m.kraScore),
      band: band(m.band),
      kpis: arr(m.kpis).filter((k: any) => k && typeof k.key === "string").map((k: any) => ({
        key: k.key, label: str(k.label) ?? k.key, actual: toNumber(k.actual),
        unit: k.unit === "inr" || k.unit === "pct" ? k.unit : "count",
        score: toNumber(k.score), weight: toNumber(k.weight), target: toNumberOrNull(k.target) ?? undefined,
      })),
    } : null,
    today: { calls: toNumber(today.calls), meetings: toNumber(today.meetings), tasks: toNumber(today.tasks) },
    rank: toNumberOrNull(r.rank),
    outOf: toNumberOrNull(r.outOf),
    leaderboard: arr(r.leaderboard).filter((x: any) => x && typeof x === "object").map((x: any) => ({ userId: str(x.userId) ?? "", name: str(x.name) ?? "", kraScore: toNumber(x.kraScore), band: band(x.band) })),
  };
}

export function useMyPerformance() {
  return useQuery({
    queryKey: ["my-performance"],
    queryFn: () => api.get<MyPerformance>("/api/dashboard/my-performance"),
    select: normalizePerformance,
    staleTime: 120_000,
  });
}
