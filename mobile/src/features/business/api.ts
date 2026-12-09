/**
 * Business dashboard data layer — the owner/manager view of the firm's business.
 * Composes the scope-aware endpoints the web owner cockpit is built on:
 *   - /api/dashboard/home            headline KPIs (AUM, clients, SIP book, leads)
 *   - /api/reports/net-sales         gross / redemption / net business this month
 *   - /api/reports/sip-health        SIP-book health (live, fresh, stopped, bounced)
 *   - /api/portfolio-intelligence    AUM composition (asset class, AMC, direct-plan)
 *
 * All are firm-wide for managers (owner/branch_head/ops/…) and own-book for RMs,
 * so the same screen serves both — the numbers just scope down for a field RM.
 */

import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { normalizeHome, type Kpi } from "../dashboard/api";
import { arr, toNumber } from "../../lib/format";

/** Current month as YYYY-MM (local — never toISOString, which shifts in IST). */
export function currentPeriod(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// ── Headline KPIs (reuse the home endpoint) ──
export interface HomeKpis { scope: "firm" | "branch" | "me"; kpis: Kpi[] }
export function useBusinessKpis() {
  return useQuery({
    // Same cache entry as Home's, so the same fetch + the same normalising.
    queryKey: ["dashboard-home"],
    queryFn: () => api.get<HomeKpis>("/api/dashboard/home"),
    select: (raw: unknown): HomeKpis => { const h = normalizeHome(raw); return { scope: h.scope, kpis: h.kpis }; },
    staleTime: 60_000,
  });
}

// ── Net sales (gross / redemption / net) ──
export interface NetSalesTotal { gross: number; redemption: number; net: number }
export interface NetSales { period: string; productType: string; total: NetSalesTotal; rows: any[] }
export function useNetSales(period: string) {
  return useQuery({
    queryKey: ["net-sales", period],
    queryFn: () => api.get<NetSales>("/api/reports/net-sales", { product: "__all__", period }),
    staleTime: 120_000,
    retry: false,
  });
}

// ── SIP book health ──
export interface SipHealth {
  period: string;
  liveSip: { amount: number; count: number };
  fresh: { amount: number; count: number };
  stopped: { amount: number; count: number };
  netSip: number;
  maturing: { amount: number; count: number };
  bounced: { amount: number; count: number };
}
export function useSipHealth(period: string) {
  return useQuery({
    queryKey: ["sip-health", period],
    queryFn: () => api.get<SipHealth>("/api/reports/sip-health", { period }),
    staleTime: 120_000,
    retry: false,
  });
}

// ── Portfolio intelligence (AUM composition) ──
export interface PiSlice { label: string; value: number; pct: number }
export interface PiScheme { scheme: string; amc: string | null; klass: string; value: number; pct: number }
export interface PortfolioIntel {
  totalAum: number; folioCount: number; investorCount: number;
  byClass: PiSlice[]; byAmc: PiSlice[]; topSchemes: PiScheme[];
  warnings: { level: string; text: string }[];
  directPlanPct: number; coveragePct: number;
  concentratedClients: { id: string; name: string; reason: string; pct: number; aum: number }[];
  scope: string; canFirm: boolean;
}
const slice = (x: any): PiSlice => ({ label: typeof x?.label === "string" && x.label ? x.label : "Other", value: toNumber(x?.value), pct: Math.max(0, Math.min(100, toNumber(x?.pct))) });

/** Lists always arrays, figures always finite numbers (a bar width of "NaN%"
 *  is a layout error on Android). */
export function normalizePortfolioIntel(raw: any): PortfolioIntel {
  const r = raw && typeof raw === "object" ? raw : {};
  return {
    ...r,
    totalAum: toNumber(r.totalAum),
    folioCount: toNumber(r.folioCount),
    investorCount: toNumber(r.investorCount),
    byClass: arr(r.byClass).filter((x) => x && typeof x === "object").map(slice),
    byAmc: arr(r.byAmc).filter((x) => x && typeof x === "object").map(slice),
    topSchemes: arr(r.topSchemes).filter((x) => x && typeof x === "object"),
    warnings: arr(r.warnings).filter((w: any) => w && typeof w.text === "string"),
    directPlanPct: toNumber(r.directPlanPct),
    coveragePct: toNumber(r.coveragePct),
    concentratedClients: arr(r.concentratedClients).filter((x) => x && typeof x === "object"),
    scope: typeof r.scope === "string" ? r.scope : "mine",
    canFirm: r.canFirm === true,
  };
}

export function usePortfolioIntel() {
  return useQuery({
    queryKey: ["portfolio-intel"],
    queryFn: () => api.get<PortfolioIntel>("/api/portfolio-intelligence"),
    select: normalizePortfolioIntel,
    staleTime: 120_000,
    retry: false,
  });
}

// ── Efforts (plan vs actual leading activities) ──
export interface EffortRow { key: string; label: string; auto: boolean; planned: number; actual: number; computed: number | null }
export interface Efforts { period: string; rows: EffortRow[] }
export function useEfforts(period: string) {
  return useQuery({
    queryKey: ["efforts", period],
    queryFn: () => api.get<Efforts>("/api/reports/efforts", { period }),
    staleTime: 120_000,
    retry: false,
  });
}

/** Previous month as YYYY-MM. */
export function prevPeriod(period: string): string {
  const [y, m] = String(period ?? "").split("-").map(Number);
  if (!y || !m) return currentPeriod();
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export const num = (v: unknown): number => { const n = Number(v ?? 0); return isFinite(n) ? n : 0; };
