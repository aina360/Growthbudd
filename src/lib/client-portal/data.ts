/**
 * What the client login shows, for one client. Callers are inside withTenant
 * and have already checked the signed-in client may see `investorId`.
 *
 * Commission columns (FDs, insurance) are never read here: nothing a client
 * sees may carry what the firm earns from them except through the disclosure
 * the rules ask for.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { firstOf, rowsOf, type Num, type When } from "./rows";
import { valueInvestorWithMoves } from "@/lib/finance/valuation";
import { monthlySipAmount } from "@/lib/metrics/sip";
import { canNominate } from "@/lib/investors/client-types";
import { isKycDone } from "@/lib/kyc/status";

export type ClientProfile = {
  id: string; name: string; pan: string | null; email: string | null; phone: string | null;
  clientType: string | null; kycStatus: string | null; kycDone: boolean;
  nominee: "on_file" | "missing" | "opted_out" | "not_applicable";
  riskProfile: string | null; riskSignedAt: string | null; riskReviewOn: string | null; riskProvisional: boolean;
  nextReviewAt: string | null;
  rm: { name: string; phone: string | null; email: string | null; avatarUrl: string | null } | null;
};

export async function loadProfile(tx: Tx, investorId: string): Promise<ClientProfile | null> {
  const r = await tx.execute(sql`
    SELECT i.id, i.name, i.pan, i.email, i.phone, i.investor_category, i.kyc_status, i.nominee_name, i.nominees,
           i.risk_profile, i.risk_profile_signed_at, i.risk_profile_expires_on, i.risk_profile_provisional, i.next_review_at,
           i.type_details,
           u.name AS rm_name, u.phone AS rm_phone, u.email AS rm_email, u.avatar_url AS rm_avatar
      FROM investors i
      LEFT JOIN users u ON u.id = i.rm_id AND u.deleted_at IS NULL
     WHERE i.id = ${investorId}::uuid
     LIMIT 1`);
  const x = firstOf<{
    id: string; name: string; pan: string | null; email: string | null; phone: string | null; investor_category: string | null;
    kyc_status: string | null; nominee_name: string | null; nominees: unknown; risk_profile: string | null;
    risk_profile_signed_at: When; risk_profile_expires_on: When; risk_profile_provisional: boolean | null; next_review_at: When;
    type_details: { nominationOptOut?: boolean; nomination?: { optOut?: boolean } } | null;
    rm_name: string | null; rm_phone: string | null; rm_email: string | null; rm_avatar: string | null;
  }>(r);
  if (!x) return null;
  const nominees = Array.isArray(x.nominees) ? x.nominees : [];
  const optedOut = !!(x.type_details?.nominationOptOut ?? x.type_details?.nomination?.optOut);
  const nominee: ClientProfile["nominee"] = !canNominate(x.investor_category)
    ? "not_applicable"
    : x.nominee_name || nominees.length ? "on_file" : optedOut ? "opted_out" : "missing";
  return {
    id: x.id, name: x.name, pan: x.pan ?? null, email: x.email ?? null, phone: x.phone ?? null,
    clientType: x.investor_category ?? null, kycStatus: x.kyc_status ?? null, kycDone: isKycDone(x.kyc_status),
    nominee,
    riskProfile: x.risk_profile ?? null,
    riskSignedAt: x.risk_profile_signed_at ? new Date(x.risk_profile_signed_at).toISOString() : null,
    riskReviewOn: x.risk_profile_expires_on ? String(x.risk_profile_expires_on).slice(0, 10) : null,
    riskProvisional: !!x.risk_profile_provisional,
    nextReviewAt: x.next_review_at ? new Date(x.next_review_at).toISOString() : null,
    rm: x.rm_name ? { name: x.rm_name, phone: x.rm_phone ?? null, email: x.rm_email ?? null, avatarUrl: x.rm_avatar ?? null } : null,
  };
}

/** "ABCDE1234F" → "ABXXXXX34F". */
export function maskPan(pan: string | null): string | null {
  if (!pan || pan.length < 6 || pan.startsWith("NOPAN")) return null;
  return `${pan.slice(0, 2)}${"X".repeat(Math.max(0, pan.length - 5))}${pan.slice(-3)}`;
}

/** The CRM's valuation, with the dated movements the year's chart and the past-date statement are drawn from. */
export const loadValuation = (tx: Tx, investorId: string) => valueInvestorWithMoves(tx, investorId);

export type ClientSip = {
  id: string; schemeName: string; folioNumber: string | null; amount: number; monthly: number;
  frequency: string; sipDate: string | null; nextOn: string | null; status: string; endDate: string | null;
};

export async function loadSips(tx: Tx, investorId: string): Promise<ClientSip[]> {
  const r = await tx.execute(sql`
    SELECT id, scheme_name, folio_number, amount, frequency, sip_date, next_installment_at, status, end_date
      FROM sips
     WHERE investor_id = ${investorId}::uuid AND status IN ('active', 'paused', 'pending')
     ORDER BY status, next_installment_at NULLS LAST, scheme_name`);
  return rowsOf<{
    id: string; scheme_name: string | null; folio_number: string | null; amount: Num; frequency: string | null;
    sip_date: string | null; next_installment_at: When; status: string; end_date: When;
  }>(r).map((s) => ({
    id: s.id, schemeName: s.scheme_name ?? "Scheme", folioNumber: s.folio_number ?? null,
    amount: Number(s.amount ?? 0), monthly: monthlySipAmount(s.amount, s.frequency),
    frequency: s.frequency ?? "monthly", sipDate: s.sip_date ?? null,
    nextOn: s.next_installment_at ? String(s.next_installment_at).slice(0, 10) : null,
    status: s.status, endDate: s.end_date ? String(s.end_date).slice(0, 10) : null,
  }));
}

export type ClientPolicy = {
  id: string; insurer: string | null; planName: string | null; policyType: string | null; policyNumber: string | null;
  sumAssured: number | null; premium: number | null; frequency: string | null; nextDue: string | null; maturity: string | null; status: string;
};

export async function loadPolicies(tx: Tx, investorId: string): Promise<ClientPolicy[]> {
  const r = await tx.execute(sql`
    SELECT id, insurer, plan_name, policy_type, policy_number, sum_assured, annual_premium, premium_frequency,
           next_premium_due_date, maturity_date, status
      FROM insurance_policies
     WHERE investor_id = ${investorId}::uuid AND status NOT IN ('cancelled', 'proposed')
     ORDER BY next_premium_due_date NULLS LAST`);
  return rowsOf<{
    id: string; insurer: string | null; plan_name: string | null; policy_type: string | null; policy_number: string | null;
    sum_assured: Num; annual_premium: Num; premium_frequency: string | null; next_premium_due_date: When; maturity_date: When; status: string;
  }>(r).map((p) => ({
    id: p.id, insurer: p.insurer, planName: p.plan_name, policyType: p.policy_type, policyNumber: p.policy_number,
    sumAssured: p.sum_assured == null ? null : Number(p.sum_assured), premium: p.annual_premium == null ? null : Number(p.annual_premium),
    frequency: p.premium_frequency, nextDue: p.next_premium_due_date ? String(p.next_premium_due_date).slice(0, 10) : null,
    maturity: p.maturity_date ? String(p.maturity_date).slice(0, 10) : null, status: p.status,
  }));
}

export type ClientFd = {
  id: string; issuer: string; schemeName: string | null; principal: number; rate: number | null;
  depositDate: string | null; maturityDate: string | null; maturityAmount: number | null; payout: string | null; status: string;
};

export async function loadFds(tx: Tx, investorId: string): Promise<ClientFd[]> {
  const r = await tx.execute(sql`
    SELECT id, issuer, scheme_name, principal, interest_rate, deposit_date, maturity_date, maturity_amount, payout, status
      FROM fixed_deposits
     WHERE investor_id = ${investorId}::uuid AND deleted_at IS NULL AND status IN ('active', 'matured')
     ORDER BY maturity_date NULLS LAST`);
  return rowsOf<{
    id: string; issuer: string; scheme_name: string | null; principal: Num; interest_rate: Num; deposit_date: When;
    maturity_date: When; maturity_amount: Num; payout: string | null; status: string;
  }>(r).map((f) => ({
    id: f.id, issuer: f.issuer, schemeName: f.scheme_name ?? null, principal: Number(f.principal ?? 0),
    rate: f.interest_rate == null ? null : Number(f.interest_rate),
    depositDate: f.deposit_date ? String(f.deposit_date).slice(0, 10) : null,
    maturityDate: f.maturity_date ? String(f.maturity_date).slice(0, 10) : null,
    maturityAmount: f.maturity_amount == null ? null : Number(f.maturity_amount), payout: f.payout ?? null, status: f.status,
  }));
}

export type ClientRequest = { id: string; ticketNo: string | null; subject: string; type: string; status: string; createdAt: string };

export async function loadRequests(tx: Tx, investorId: string): Promise<ClientRequest[]> {
  const r = await tx.execute(sql`
    SELECT id, ticket_no, subject, type, status, created_at
      FROM service_requests
     WHERE investor_id = ${investorId}::uuid
     ORDER BY created_at DESC
     LIMIT 30`);
  return rowsOf<{ id: string; ticket_no: string | null; subject: string; type: string; status: string; created_at: string | Date }>(r).map((x) => ({
    id: x.id, ticketNo: x.ticket_no ?? null, subject: x.subject, type: x.type, status: x.status,
    createdAt: new Date(x.created_at).toISOString(),
  }));
}

// ---------------------------------------------------------------- goals

export type GoalLinkTarget = {
  kind: "folio" | "sip";
  id: string;
  label: string;
  detail: string;
  /** Value today (folio) or monthly amount (SIP). */
  amount: number;
  /** % of it this goal takes. */
  pct: number;
  /** % still free across the client's other goals. */
  free: number;
};

export type ClientGoal = {
  id: string; name: string; category: string; targetAmount: number; presentTarget: number | null; targetDate: string;
  inflationPct: number | null; expectedReturn: number | null;
  currentValue: number; progressPct: number; requiredMonthlySip: number | null; existingMonthlySip: number | null;
  gapAmount: number | null; status: string; linkedCount: number;
};

export async function loadGoals(tx: Tx, investorId: string): Promise<ClientGoal[]> {
  const r = await tx.execute(sql`
    SELECT id, name, category, target_amount, present_target_amount, target_date, inflation_pct, expected_return,
           current_value, progress_pct, required_monthly_sip, existing_monthly_sip, gap_amount, status,
           jsonb_array_length(COALESCE(linked_folios, '[]'::jsonb)) + jsonb_array_length(COALESCE(linked_sips, '[]'::jsonb)) AS linked
      FROM goals
     WHERE investor_id = ${investorId}::uuid AND status <> 'abandoned'
     ORDER BY target_date`);
  const n = (v: unknown) => (v == null ? null : Number(v));
  return rowsOf<{
    id: string; name: string; category: string; target_amount: Num; present_target_amount: Num; target_date: string | Date;
    inflation_pct: Num; expected_return: Num; current_value: Num; progress_pct: Num; required_monthly_sip: Num;
    existing_monthly_sip: Num; gap_amount: Num; status: string; linked: Num;
  }>(r).map((g) => ({
    id: g.id, name: g.name, category: g.category, targetAmount: Number(g.target_amount), presentTarget: n(g.present_target_amount),
    targetDate: String(g.target_date).slice(0, 10), inflationPct: n(g.inflation_pct), expectedReturn: n(g.expected_return),
    currentValue: Number(g.current_value ?? 0), progressPct: Number(g.progress_pct ?? 0),
    requiredMonthlySip: n(g.required_monthly_sip), existingMonthlySip: n(g.existing_monthly_sip), gapAmount: n(g.gap_amount),
    status: g.status, linkedCount: Number(g.linked ?? 0),
  }));
}

type AllocRow = { id: string; linked_folios: string[] | null; linked_sips: string[] | null; folio_allocations: Array<{ folioId: string; allocationPct: number }> | null; sip_allocations: Array<{ sipId: string; allocationPct: number }> | null };

export type Alloc = { folioId?: string; sipId?: string; allocationPct: number };

export const pctOf = (id: string, linked: string[] | null, allocs: Alloc[] | null, key: "folioId" | "sipId") => {
  if (!(linked ?? []).includes(id)) return 0;
  const a = (allocs ?? []).find((x) => x[key] === id);
  return a ? Number(a.allocationPct) : 100;
};

/** Every folio and live SIP of the client, with this goal's share and what is free. */
export async function loadGoalLinkTargets(tx: Tx, investorId: string, goalId: string): Promise<GoalLinkTarget[]> {
  const goalRows = await tx.execute(sql`SELECT id, linked_folios, linked_sips, folio_allocations, sip_allocations
                     FROM goals WHERE investor_id = ${investorId}::uuid AND status <> 'abandoned'`);
  const folioRows = await tx.execute(sql`SELECT id, folio_number, amc_name, aum, schemes FROM folios
                    WHERE investor_id = ${investorId}::uuid AND closed_at IS NULL ORDER BY aum DESC NULLS LAST`);
  const sipRows = await tx.execute(sql`SELECT id, scheme_name, folio_number, amount, frequency FROM sips
                    WHERE investor_id = ${investorId}::uuid AND status IN ('active', 'paused', 'pending') ORDER BY amount DESC`);
  const all = rowsOf<AllocRow>(goalRows);
  const targets: GoalLinkTarget[] = [];
  type SchemeLine = { value?: Num; units?: Num; schemeName?: string };
  for (const f of rowsOf<{ id: string; folio_number: string | null; amc_name: string | null; aum: Num; schemes: SchemeLine[] | null }>(folioRows)) {
    const mine = all.find((g) => g.id === goalId);
    const pct = mine ? pctOf(f.id, mine.linked_folios, mine.folio_allocations, "folioId") : 0;
    const others = all.filter((g) => g.id !== goalId).reduce((s, g) => s + pctOf(f.id, g.linked_folios, g.folio_allocations, "folioId"), 0);
    const schemes = Array.isArray(f.schemes) ? f.schemes.filter((x) => Number(x?.value ?? x?.units ?? 0) > 0) : [];
    // One scheme in the folio: name it by the scheme, as the Goals page does.
    const one = schemes.length === 1 && schemes[0].schemeName ? schemes[0].schemeName : null;
    targets.push({
      kind: "folio", id: f.id,
      label: one ?? f.amc_name ?? "Folio",
      detail: [one ? f.amc_name : null, `Folio ${f.folio_number ?? "—"}`, !one && schemes.length ? `${schemes.length} scheme${schemes.length === 1 ? "" : "s"}` : null].filter(Boolean).join(" · "),
      amount: Number(f.aum ?? 0), pct, free: Math.max(0, 100 - others),
    });
  }
  for (const s of rowsOf<{ id: string; scheme_name: string | null; folio_number: string | null; amount: Num; frequency: string | null }>(sipRows)) {
    const mine = all.find((g) => g.id === goalId);
    const pct = mine ? pctOf(s.id, mine.linked_sips, mine.sip_allocations, "sipId") : 0;
    const others = all.filter((g) => g.id !== goalId).reduce((sum, g) => sum + pctOf(s.id, g.linked_sips, g.sip_allocations, "sipId"), 0);
    targets.push({
      kind: "sip", id: s.id, label: s.scheme_name ?? "SIP", detail: `SIP · folio ${s.folio_number ?? "—"}`,
      amount: monthlySipAmount(s.amount, s.frequency), pct, free: Math.max(0, 100 - others),
    });
  }
  return targets;
}
