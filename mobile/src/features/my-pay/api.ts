/**
 * My pay — the signed-in person's OWN pay, as the web's /dashboard/my-pay shows
 * it. Every endpoint is pinned to the session user on the server; no capability
 * applies (the web nav shows My pay to everyone).
 *
 *  GET  /api/me/pay/payslips          payslips (approved / paid runs), incentives, loans
 *  GET  /api/me/pay/payslips/:runId   one payslip: the run's frozen lines and totals
 *  GET  /api/me/pay/claims            own expense claims          POST: claim one
 *  PATCH /api/me/pay/claims/:id       { action: "withdraw" }
 *  GET  /api/me/pay/declaration       this year's tax declaration PUT: save / submit
 *
 * Nothing here recalculates pay: every figure is the server's.
 * Salary is sensitive, so these queries leave the cache soon after their screen
 * closes (short gcTime) — the persisted cache keeps them only briefly.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../../api/client";

const GC = 2 * 60_000;
export const MY_PAY_KEY = ["my-pay"] as const;

export interface PayslipRow {
  runId: string;
  /** First of the month, "YYYY-MM-DD". */
  period: string;
  status: "approved" | "paid" | string;
  onHold: boolean;
  gross: number | null;
  net: number | null;
}
export interface IncentiveRow { id: string; plan: string; periodStart: string; periodEnd: string; amount: number; status: string; summary: string | null }
export interface LoanRow { id: string; kind: string; principal: number; emi: number; status: string; balance: number }
export interface MyPay { payslips: PayslipRow[]; incentives: IncentiveRow[]; loans: LoanRow[] }

export interface PayLine { code: string; label: string; amount: number; why: string }
export interface Payslip {
  runId: string;
  period: string;
  status: string;
  firm: string;
  employee: { name: string; employeeCode: string | null; department: string | null; workState: string | null };
  payableDays: number;
  baseDays: number;
  lopDays: number;
  earnings: PayLine[];
  deductions: PayLine[];
  employer: PayLine[];
  gross: number;
  totalDeductions: number;
  net: number;
}

export interface ClaimRow {
  id: string;
  category: string;
  claimDate: string;
  amount: number;
  billNumber: string | null;
  description: string | null;
  status: string;
  decisionNote: string | null;
  /** "Nov 2026" once the claim is on an approved / paid run. */
  inRun: string | null;
}

export type Regime = "new" | "old";
export interface Declaration {
  rentPaid?: number;
  metro?: boolean;
  landlordName?: string;
  landlordPan?: string;
  sec80c?: number;
  sec80dSelf?: number;
  sec80dParents?: number;
  seniorSelf?: boolean;
  seniorParents?: boolean;
  homeLoanInterest?: number;
  nps80ccd1b?: number;
  otherDeductions?: number;
  prevIncome?: number;
  prevTds?: number;
}
export type ProofKey = "rentPaid" | "sec80c" | "sec80dSelf" | "sec80dParents" | "homeLoanInterest" | "nps80ccd1b" | "otherDeductions";
export interface Proof { status: "submitted" | "verified" | "rejected"; amount?: number; note?: string }
export interface TaxDeclaration {
  fyLabel: string;
  proofDeadline: string;
  regime: Regime;
  declared: Declaration;
  proofs: Partial<Record<ProofKey, Proof>>;
  submitted: boolean;
  proofItems: Array<{ key: ProofKey; label: string; hint: string }>;
  warnings: string[];
  /** The year's tax for the SAVED declaration (null until payroll has a salary). */
  projection: { yearNew: number; yearOld: number; monthlyTds: number; alreadyDeducted: number } | null;
}

// ── Normalising: every list an array, every figure a number or null ──
const o = (v: unknown): Record<string, any> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {});
const list = (v: unknown): Record<string, any>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
const s = (v: unknown, d = ""): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : d);
const sn = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
const n = (v: unknown): number | null => {
  if (v == null || v === "" || typeof v === "boolean") return null;
  const x = typeof v === "number" ? v : Number(String(v).replace(/[,₹\s]/g, ""));
  return Number.isFinite(x) ? x : null;
};
const line = (l: Record<string, any>): PayLine => ({ code: s(l.code), label: s(l.label, "—"), amount: n(l.amount) ?? 0, why: s(l.why) });

export function normalizeMyPay(raw: unknown): MyPay {
  const r = o(raw);
  return {
    payslips: list(r.payslips).filter((x) => x.runId != null).map((x) => ({ ...x, runId: String(x.runId), period: s(x.period), status: s(x.status), onHold: x.onHold === true, gross: n(x.gross), net: n(x.net) })),
    incentives: list(r.incentives).map((x, i) => ({ ...x, id: s(x.id, `inc-${i}`), plan: s(x.plan, "Incentive"), periodStart: s(x.periodStart), periodEnd: s(x.periodEnd), amount: n(x.amount) as number, status: s(x.status), summary: sn(x.summary) })),
    loans: list(r.loans).map((x, i) => ({ ...x, id: s(x.id, `loan-${i}`), kind: s(x.kind), principal: n(x.principal) as number, emi: n(x.emi) as number, status: s(x.status), balance: n(x.balance) as number })),
  };
}

export function normalizePayslip(raw: unknown): Payslip {
  const r = o(raw);
  const e = o(r.employee);
  return {
    ...r,
    runId: s(r.runId), period: s(r.period), status: s(r.status), firm: s(r.firm),
    employee: { name: s(e.name, "—"), employeeCode: sn(e.employeeCode), department: sn(e.department), workState: sn(e.workState) },
    payableDays: n(r.payableDays) as number, baseDays: n(r.baseDays) as number, lopDays: n(r.lopDays) as number,
    earnings: list(r.earnings).map(line), deductions: list(r.deductions).map(line), employer: list(r.employer).map(line),
    gross: n(r.gross) as number, totalDeductions: n(r.totalDeductions) as number, net: n(r.net) as number,
  };
}

export function normalizeClaims(raw: unknown): { claims: ClaimRow[] } {
  const r = o(raw);
  return {
    claims: list(r.claims).filter((x) => x.id != null).map((x) => ({
      ...x, id: String(x.id), category: s(x.category, "other"), claimDate: s(x.claimDate), amount: n(x.amount) as number,
      billNumber: sn(x.billNumber), description: sn(x.description), status: s(x.status), decisionNote: sn(x.decisionNote), inRun: sn(x.inRun),
    })),
  };
}

export function normalizeDeclaration(raw: unknown): TaxDeclaration {
  const r = o(raw);
  const p = r.projection && typeof r.projection === "object" ? o(r.projection) : null;
  return {
    ...r,
    fyLabel: s(r.fyLabel), proofDeadline: s(r.proofDeadline),
    regime: r.regime === "old" ? "old" : "new",
    declared: o(r.declared) as Declaration,
    proofs: o(r.proofs) as TaxDeclaration["proofs"],
    submitted: r.submitted === true,
    proofItems: list(r.proofItems).filter((x) => typeof x.key === "string").map((x) => ({ key: x.key as ProofKey, label: s(x.label, x.key), hint: s(x.hint) })),
    warnings: Array.isArray(r.warnings) ? r.warnings.filter((w: unknown): w is string => typeof w === "string" && !!w) : [],
    projection: p ? { yearNew: n(p.yearNew) ?? 0, yearOld: n(p.yearOld) ?? 0, monthlyTds: n(p.monthlyTds) ?? 0, alreadyDeducted: n(p.alreadyDeducted) ?? 0 } : null,
  };
}

/** The server answered, but has no such endpoint yet (an older CRM build). */
export const isMissingEndpoint = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 405);

export function useMyPay() {
  return useQuery({ queryKey: [...MY_PAY_KEY, "slips"], queryFn: () => api.get<MyPay>("/api/me/pay/payslips"), select: normalizeMyPay, gcTime: GC });
}

export function usePayslip(runId: string | undefined) {
  return useQuery({
    queryKey: [...MY_PAY_KEY, "slip", runId],
    queryFn: () => api.get<Payslip>(`/api/me/pay/payslips/${encodeURIComponent(runId!)}`),
    select: normalizePayslip,
    enabled: !!runId,
    gcTime: GC,
  });
}

export function useMyClaims() {
  return useQuery({
    queryKey: [...MY_PAY_KEY, "claims"],
    queryFn: () => api.get<{ claims: ClaimRow[] }>("/api/me/pay/claims"),
    select: normalizeClaims,
    gcTime: GC,
    retry: (n, e) => !isMissingEndpoint(e) && n < 2,
  });
}

export function useMyDeclaration() {
  return useQuery({
    queryKey: [...MY_PAY_KEY, "tax"],
    queryFn: () => api.get<TaxDeclaration>("/api/me/pay/declaration"),
    select: normalizeDeclaration,
    gcTime: GC,
    retry: (n, e) => !isMissingEndpoint(e) && n < 2,
  });
}

export interface NewClaim { category: string; claimDate: string; amount: number; billNumber?: string; description: string }

export function useCreateClaim() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: NewClaim) => api.post<{ id: string }>("/api/me/pay/claims", b),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...MY_PAY_KEY, "claims"] }),
  });
}

export function useWithdrawClaim() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.patch(`/api/me/pay/claims/${encodeURIComponent(id)}`, { action: "withdraw" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...MY_PAY_KEY, "claims"] }),
  });
}

export function useSaveDeclaration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { regime: Regime; declared: Declaration; submit: boolean; proofs?: Partial<Record<ProofKey, { amount: number }>> }) =>
      api.put("/api/me/pay/declaration", b),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...MY_PAY_KEY, "tax"] }),
  });
}
