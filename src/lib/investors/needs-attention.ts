/**
 * "Needs attention" on the client page (Design B, 2026-12-16): the one list
 * of what is wrong or missing on a client, each with the button that fixes it.
 *
 * It replaces three places that each said part of this — the Client setup
 * checklist, the health score's deductions and the summary row's late counts.
 * Pure (no I/O): the page hands over facts it has already loaded.
 *
 * Order is what blocks business first (risk profile, KYC), then what is late
 * (tasks, the review, the deadline on a request, silence), then record gaps
 * (nominee, bank, verified contact, blank profile fields). A fact passed as
 * null is not tracked for this firm or this client type — a minor or a
 * company never gets "Nominee missing" (lib/investors/client-types.ts).
 */

export type AttentionLevel = "block" | "late" | "gap";

/** What the row's button does: open a link, or one of the page's own controls. */
export type AttentionAction =
  | { kind: "link"; href: string; label: string }
  | { kind: "setup" } // the guided client setup
  | { kind: "verify" } // Verify email / phone
  | { kind: "log" }; // Log call / visit

export type AttentionItem = {
  key: string;
  level: AttentionLevel;
  text: string;
  action?: AttentionAction;
};

export type AttentionFacts = {
  investorId: string;
  risk: "ok" | "missing" | "expired" | null;
  kyc: boolean | null;
  nominee: boolean | null;
  bank: boolean | null;
  emailVerified: boolean | null;
  phoneVerified: boolean | null;
  /** Profile fields still blank, beyond the items above, as labels. */
  missingFields: string[];
  lateTasks: number;
  /** The next review date when it has passed (ISO), else null. */
  reviewOverdueSince: string | null;
  /** An active SIP but no portfolio value on record. */
  sipWithoutValue: boolean;
  /** The health score's deductions, already in plain words. */
  healthFactors: Array<{ key: string; label: string; why?: string }>;
  /** Formats a date for the text ("7 Feb 2027"). */
  formatDate: (iso: string) => string;
};

/** Health items the rows above already say in their own words. */
const COVERED = new Set(["kyc", "nominee", "bank", "risk_profile", "review"]);

export function needsAttention(f: AttentionFacts): AttentionItem[] {
  const items: AttentionItem[] = [];
  const health = new Map(f.healthFactors.map((h) => [h.key, h]));

  // ── Blocks business ──
  if (f.risk === "missing") {
    items.push({ key: "risk", level: "block", text: "Risk profile not done",
      action: { kind: "link", href: `/dashboard/risk-profiles/new?investorId=${f.investorId}`, label: "Start" } });
  } else if (f.risk === "expired") {
    items.push({ key: "risk", level: "block", text: "Risk profile is due for review",
      action: { kind: "link", href: `/dashboard/risk-profiles/new?investorId=${f.investorId}`, label: "Renew" } });
  }
  if (f.kyc === false) items.push({ key: "kyc", level: "block", text: "KYC not verified", action: { kind: "setup" } });

  // ── Late ──
  if (f.lateTasks > 0) {
    items.push({ key: "tasks", level: "late", text: `${f.lateTasks} task${f.lateTasks === 1 ? "" : "s"} overdue`,
      action: { kind: "link", href: "#rp-open_tasks", label: "Open" } });
  }
  if (f.reviewOverdueSince) {
    items.push({ key: "review", level: "late", text: `Review was due on ${f.formatDate(f.reviewOverdueSince)}`,
      action: { kind: "link", href: `/dashboard/review-meetings/new?investorId=${f.investorId}`, label: "Schedule" } });
  }
  const sr = health.get("sr");
  if (sr) items.push({ key: "sr", level: "late", text: "A service request is past its deadline",
    action: { kind: "link", href: "#rp-service_requests", label: "Open" } });
  if (f.sipWithoutValue) {
    items.push({ key: "sip_value", level: "late", text: "SIP is running but no portfolio value is loaded — check the folios",
      action: { kind: "link", href: "#rel-folios", label: "Open folios" } });
  }
  const contact = health.get("contact");
  if (contact) items.push({ key: "contact", level: "late", text: contact.label, action: { kind: "log" } });
  const redemption = health.get("redemption_risk");
  if (redemption) items.push({ key: "redemption_risk", level: "late", text: redemption.label });
  const dormant = health.get("dormant");
  if (dormant) items.push({ key: "dormant", level: "late", text: dormant.label });

  // ── Record gaps ──
  if (f.nominee === false) items.push({ key: "nominee", level: "gap", text: "Nominee not recorded",
    action: { kind: "link", href: "#rel-nominees", label: "Add" } });
  if (f.bank === false) items.push({ key: "bank", level: "gap", text: "Bank account not recorded", action: { kind: "setup" } });
  const email = f.emailVerified === false, phone = f.phoneVerified === false;
  if (email || phone) {
    const what = email && phone ? "Email and phone" : email ? "Email" : "Phone";
    items.push({ key: "verify", level: "gap", text: `${what} not verified`, action: { kind: "verify" } });
  }
  for (const h of f.healthFactors) {
    if (COVERED.has(h.key) || ["sr", "contact", "redemption_risk", "dormant"].includes(h.key)) continue;
    items.push({ key: h.key, level: "gap", text: h.label });
  }
  if (f.missingFields.length) {
    items.push({ key: "fields", level: "gap", text: `Missing: ${f.missingFields.join(", ")}`,
      action: { kind: "link", href: `/dashboard/investors/${f.investorId}/edit`, label: "Add" } });
  }
  return items;
}
