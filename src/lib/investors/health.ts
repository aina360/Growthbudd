/**
 * Client-side helpers for computing investor health, dormancy, review
 * cadence adherence, and at-a-glance compliance flags.
 *
 * Pure functions — no DB access, no network. Feed them the investor row
 * (the same shape the detail page already loads from drizzle).
 */

import { needsNominee, typeHas } from "@/lib/investors/type-rules";

export type HealthBand = "green" | "amber" | "red";

export type InvestorForHealth = {
  status?: string | null;
  serviceTier?: string | null;
  lastContactAt?: Date | string | null;
  lastReviewAt?: Date | string | null;
  nextReviewAt?: Date | string | null;
  /** The client's review cadence (preset, or custom days which win). */
  reviewFrequency?: string | null;
  reviewFrequencyDays?: number | null;
  lastTransactionAt?: Date | string | null;
  kycStatus?: string | null;
  ckycExpiryAt?: Date | string | null;
  fatcaExpiryAt?: Date | string | null;
  fatcaStatus?: string | null;
  nomineeName?: string | null;
  /** The client type and its details decide whether a nominee or a PAN–Aadhaar link applies. */
  investorCategory?: string | null;
  nominees?: unknown;
  typeDetails?: import("@/lib/investors/client-types").ClientTypeDetails | null;
  bankAccountNumberMasked?: string | null;
  panAadhaarLinkStatus?: string | null;
  riskProfile?: string | null;
  riskProfileSignedAt?: Date | string | null;
  redemptionRiskFlaggedAt?: Date | string | null;
  /** A service request left open too long (caller can pass `true` when
   *  any open SR has `sla_resolution_at < now()`). */
  hasOpenSrBreach?: boolean;
};

function toDate(v: Date | string | null | undefined): Date | null {
  if (!v) return null;
  return v instanceof Date ? v : new Date(v);
}

function daysSince(v: Date | string | null | undefined, now = new Date()): number | null {
  const d = toDate(v);
  if (!d || isNaN(d.getTime())) return null;
  return Math.floor((now.getTime() - d.getTime()) / 86_400_000);
}

function daysUntil(v: Date | string | null | undefined, now = new Date()): number | null {
  const d = toDate(v);
  if (!d || isNaN(d.getTime())) return null;
  return Math.floor((d.getTime() - now.getTime()) / 86_400_000);
}

/** Cadence per service tier in days. A=90 (quarterly), B=180 (half-yearly), C=365 (annual).
 *  Service tier left the client master on 2026-10-13: only a client with no
 *  review frequency of its own still falls back to it. */
const TIER_CADENCE: Record<string, number> = { A: 90, B: 180, C: 365 };
const FREQUENCY_DAYS: Record<string, number> = { monthly: 30, quarterly: 90, half_yearly: 180, annual: 365 };

/** India calendar day of an instant, as a day number. */
function istDay(d: Date): number {
  return Math.floor((d.getTime() + 5.5 * 36e5) / 86_400_000);
}

/**
 * The client's review state, from what the CRM actually schedules: the next
 * review date first (the same column every "review due" count reads, compared
 * as an India date), else the client's cadence counted from the last review.
 * `cadence` 0 = no cadence at all, so nothing is expected.
 */
function reviewState(inv: InvestorForHealth, now: Date): { cadence: number; overdue: number | null; never: boolean } {
  const cadence =
    (inv.reviewFrequencyDays && inv.reviewFrequencyDays > 0 ? inv.reviewFrequencyDays : 0) ||
    FREQUENCY_DAYS[inv.reviewFrequency ?? ""] ||
    TIER_CADENCE[inv.serviceTier ?? ""] ||
    0;
  const next = toDate(inv.nextReviewAt);
  if (next && !isNaN(next.getTime())) {
    const late = istDay(now) - istDay(next);
    return { cadence, overdue: late > 0 ? late : null, never: false };
  }
  if (cadence === 0) return { cadence, overdue: null, never: false };
  const gap = daysSince(inv.lastReviewAt, now);
  if (gap == null) return { cadence, overdue: null, never: true };
  return { cadence, overdue: gap > cadence ? gap - cadence : null, never: false };
}

export type HealthBreakdown = {
  score: number;
  band: HealthBand;
  factors: Array<{
    key: string;
    label: string;
    deduction: number;
    why: string;
  }>;
};

/**
 * Composite client health score. Starts at 100 and deducts for each red
 * flag. Each deduction has a label so the UI can list "why" inline.
 */
export function clientHealth(
  inv: InvestorForHealth,
  now = new Date()
): HealthBreakdown {
  const factors: HealthBreakdown["factors"] = [];
  let score = 100;

  // 1. Last contact recency
  const contactGap = daysSince(inv.lastContactAt, now);
  if (contactGap == null) {
    factors.push({
      key: "contact",
      label: "No contact recorded",
      deduction: 20,
      why: "Set last_contact_at when you call/meet/WA the client",
    });
    score -= 20;
  } else if (contactGap > 90) {
    factors.push({
      key: "contact",
      label: `${contactGap}d since last contact`,
      deduction: 25,
      why: "More than 90 days of silence",
    });
    score -= 25;
  } else if (contactGap > 45) {
    factors.push({
      key: "contact",
      label: `${contactGap}d since last contact`,
      deduction: 10,
      why: "45+ days silent — schedule a touchpoint",
    });
    score -= 10;
  }

  // 2. Review cadence — the client's next review date / review frequency
  const rv = reviewState(inv, now);
  // Quarterly or tighter weighs more, as tier A did.
  const tight = rv.cadence > 0 && rv.cadence <= 90;
  if (rv.never) {
    factors.push({
      key: "review",
      label: "No review yet",
      deduction: 15,
      why: `A review is expected every ${rv.cadence} days`,
    });
    score -= 15;
  } else if (rv.overdue != null) {
    const ded = tight ? 15 : 10;
    factors.push({
      key: "review",
      label: `Review overdue ${rv.overdue}d`,
      deduction: ded,
      why: "The next review date has passed",
    });
    score -= ded;
  }

  // 3. KYC hygiene
  if (
    inv.kycStatus === "expired" ||
    inv.kycStatus === "rejected" ||
    inv.kycStatus === "re_kyc_required"
  ) {
    factors.push({
      key: "kyc",
      label: `KYC ${inv.kycStatus}`,
      deduction: 20,
      why: "Investments can't progress until KYC is clean",
    });
    score -= 20;
  } else {
    const ckycExpiry = daysUntil(inv.ckycExpiryAt, now);
    if (ckycExpiry != null && ckycExpiry < 30) {
      factors.push({
        key: "kyc",
        label: `CKYC expires in ${ckycExpiry}d`,
        deduction: 10,
        why: "CKYC renewal needed",
      });
      score -= 10;
    }
  }

  // 4. PAN-Aadhaar — an adult individual's PAN only (lib/investors/type-rules.ts)
  if (
    typeHas.adultFields(inv.investorCategory) &&
    (inv.panAadhaarLinkStatus === "not_linked" ||
    inv.panAadhaarLinkStatus === "pending")
  ) {
    factors.push({
      key: "pan_aadhaar",
      label: "PAN-Aadhaar not linked",
      deduction: 10,
      why: "Unlinked PAN can block new investments AMC-side",
    });
    score -= 10;
  }

  // 5. FATCA
  const fatcaExpiry = daysUntil(inv.fatcaExpiryAt, now);
  if (inv.fatcaStatus === "expired") {
    factors.push({
      key: "fatca",
      label: "FATCA expired",
      deduction: 10,
      why: "Refresh FATCA declaration",
    });
    score -= 10;
  } else if (fatcaExpiry != null && fatcaExpiry < 30) {
    factors.push({
      key: "fatca",
      label: `FATCA expires in ${fatcaExpiry}d`,
      deduction: 5,
      why: "Renew FATCA",
    });
    score -= 5;
  }

  // 6. Nominee — only a type that can nominate, and not after an opt-out
  if (needsNominee(inv)) {
    factors.push({
      key: "nominee",
      label: "Nominee missing",
      deduction: 10,
      why: "Transmission risk — capture nominee",
    });
    score -= 10;
  }

  // 7. Bank
  if (
    !inv.bankAccountNumberMasked ||
    inv.bankAccountNumberMasked.trim() === ""
  ) {
    factors.push({
      key: "bank",
      label: "Bank details missing",
      deduction: 8,
      why: "Required for redemption + mandate",
    });
    score -= 8;
  }

  // 8. Risk profile
  const rpGap = daysSince(inv.riskProfileSignedAt, now);
  if (!inv.riskProfile || !inv.riskProfileSignedAt) {
    factors.push({
      key: "risk_profile",
      label: "Risk profile missing",
      deduction: 10,
      why: "SEBI: advisory needs a signed risk profile",
    });
    score -= 10;
  } else if (rpGap != null && rpGap > 365) {
    factors.push({
      key: "risk_profile",
      label: `Risk profile ${Math.floor(rpGap / 30)}mo old`,
      deduction: 5,
      why: "Risk profile should be refreshed annually",
    });
    score -= 5;
  }

  // 9. Explicit redemption-risk flag
  if (inv.redemptionRiskFlaggedAt) {
    factors.push({
      key: "redemption_risk",
      label: "Flagged redemption-risk",
      deduction: 20,
      why: "System flagged this client as redemption risk",
    });
    score -= 20;
  }

  // 10. A service request left open too long
  if (inv.hasOpenSrBreach) {
    factors.push({
      key: "sr",
      label: "Service request pending too long",
      deduction: 12,
      why: "A service request is still open",
    });
    score -= 12;
  }

  // 11. Client dormancy
  const txGap = daysSince(inv.lastTransactionAt, now);
  if (inv.status === "active" && txGap != null && txGap > 180) {
    factors.push({
      key: "dormant",
      label: `Dormant ${Math.floor(txGap / 30)}mo`,
      deduction: 8,
      why: "No transactions in >180 days",
    });
    score -= 8;
  }

  const clamped = Math.max(0, Math.min(100, score));
  return {
    score: clamped,
    band: clamped >= 80 ? "green" : clamped >= 60 ? "amber" : "red",
    factors,
  };
}

/**
 * Convenience: the persistable health columns for an investor row. Spread into
 * a Drizzle insert/update. Pure (no DB) so it's safe to call anywhere.
 * `band` is the `clientHealth` band; we persist the numeric score + band.
 */
export function healthFields(
  inv: InvestorForHealth,
  now = new Date()
): { healthScore: number; healthBand: HealthBand; healthScoredAt: Date } {
  const { score, band } = clientHealth(inv, now);
  return { healthScore: score, healthBand: band, healthScoredAt: now };
}

export function dormancyDays(inv: InvestorForHealth, now = new Date()): number | null {
  return daysSince(inv.lastTransactionAt, now);
}

export function daysSinceReview(inv: InvestorForHealth, now = new Date()): number | null {
  return daysSince(inv.lastReviewAt, now);
}

export function reviewOverdue(inv: InvestorForHealth, now = new Date()): boolean {
  const rv = reviewState(inv, now);
  return rv.never || rv.overdue != null;
}

/** Tone classes that match the rest of the platform's palette. */
export function healthBandClasses(b: HealthBand) {
  switch (b) {
    case "green":
      return {
        chip: "bg-emerald-50 text-emerald-700 border-emerald-200",
        dot: "bg-emerald-500",
        bar: "bg-emerald-500",
        label: "Healthy",
      };
    case "amber":
      return {
        chip: "bg-amber-50 text-amber-700 border-amber-200",
        dot: "bg-amber-500",
        bar: "bg-amber-500",
        label: "Watch",
      };
    case "red":
      return {
        chip: "bg-rose-50 text-rose-700 border-rose-200",
        dot: "bg-rose-500",
        bar: "bg-rose-500",
        label: "At risk",
      };
  }
}
