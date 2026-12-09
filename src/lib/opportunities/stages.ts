/**
 * The opportunity journey — what happens when an EXISTING client wants
 * another product. Pure data and functions: the blueprint catalog seeds from
 * here, the engine (journey.ts) walks it, and the tests read it.
 *
 *   identified → discussion → suitability → proposal → accepted
 *      ├─ mf         mf_transaction → txn_review → rta_check
 *      ├─ insurance  ins_proposal_form → ins_underwriting → ins_issued
 *      └─ general    gen_executed                   (no suitability stage)
 *   → won.   "lost" is reachable from every open stage.
 *
 * Unlike the lead journey, many of these stages are usually ALREADY done for
 * a client the firm serves. The engine checks each one as the journey reaches
 * it and skips it — with a history row saying why.
 *
 * KYC, UCC and mandate are NOT steps (removed at the firm's request,
 * 2026-10-17): they belong to client onboarding. "Transaction placed" still
 * cannot be entered without them (gateFor in journey.ts).
 *
 * ── Insurance journeys (per-firm flag "insuranceJourneys", Investment
 * Options, 2026-11-30) — the firm's two Zoho blueprints, redesigned:
 *
 *   ins_general  identified → gi_documents → gi_quotation → gi_review → gi_boe
 *                → gi_payment → gi_insurer → gi_verify → gi_sent → won
 *   ins_life     identified → li_documents → li_quotation → li_submitted
 *                → li_medicals → li_decision → li_post_issue → won
 *
 * An opportunity keeps the journey it was opened on (step_details._journey),
 * so switching the flag never strands one mid-way. Every step of these two
 * can also go back one step ("Move back"), which replaces Zoho's many
 * "Back to …" transitions.
 */

import type { SeedStage } from "@/lib/blueprints/lead_to_client";
import type { OpportunityPipeline } from "./products";

export const OPPORTUNITY_BLUEPRINT_NAME = "Existing client — new product";
export const OPPORTUNITY_MODULE = "opportunities";

export type OpportunityStageKey =
  | "identified" | "discussion" | "suitability" | "proposal" | "accepted"
  | "mf_transaction" | "txn_review" | "rta_check"
  | "ins_proposal_form" | "ins_underwriting" | "ins_issued"
  | "gen_executed" | "won" | "lost"
  | "gi_documents" | "gi_quotation" | "gi_review" | "gi_boe" | "gi_payment" | "gi_insurer" | "gi_verify" | "gi_sent"
  | "li_documents" | "li_quotation" | "li_submitted" | "li_medicals" | "li_decision" | "li_post_issue";

export const OPPORTUNITY_STAGES: SeedStage[] = [
  { key: "identified", name: "Need identified", order: 1, ownerRole: "sales", requiredFields: [], slaDays: 2,
    allowedActions: ["log_call", "schedule_meeting"],
    description: "The client asked, or the RM spotted the need. Talk to them within two days." },
  { key: "discussion", name: "Discussion / meeting", order: 2, ownerRole: "sales", requiredFields: [], slaDays: 7,
    allowedActions: ["schedule_meeting", "capture_notes"],
    description: "Understand what the client wants and why." },
  { key: "suitability", name: "Suitability check", order: 3, ownerRole: "sales", requiredFields: [], slaDays: 5,
    allowedActions: ["send_risk_profile", "record_needs_analysis"],
    description: "MF: a current, client-confirmed risk profile. Insurance: a recorded needs analysis. Skipped when already on file." },
  { key: "proposal", name: "Proposal / quote shared", order: 4, ownerRole: "sales", requiredFields: [], slaDays: 7,
    allowedActions: ["create_proposal", "share_quote"],
    description: "A proposal or quote is with the client." },
  { key: "accepted", name: "Client accepted", order: 5, ownerRole: "sales", requiredFields: [], slaDays: 5,
    allowedActions: ["record_acceptance"],
    description: "The client said yes." },
  { key: "mf_transaction", name: "Transaction placed", order: 6, ownerRole: "back_office", requiredFields: [], slaDays: 3,
    allowedActions: ["place_order"], description: "Needs KYC verified, a UCC and, for a SIP, a mandate covering it. Done when the purchase or SIP appears on the client." },
  { key: "txn_review", name: "Approve / reject transaction", order: 7, ownerRole: "back_office", requiredFields: [], slaDays: 2,
    allowedActions: ["approve_transaction", "reject_transaction"],
    description: "Operations checks the transaction. Approved: it moves to the RTA data check. Rejected: it goes back to Transaction placed with a task to fix it." },
  { key: "rta_check", name: "RTA data check", order: 8, ownerRole: "back_office", requiredFields: [], slaDays: 5,
    allowedActions: ["check_rta_status"],
    description: "A task is created to check the transaction against the RTA (CAMS / KFintech) data. The client is won only once that task is completed." },
  { key: "ins_proposal_form", name: "Proposal form submitted", order: 9, ownerRole: "sales", requiredFields: [], slaDays: 5,
    allowedActions: ["submit_proposal_form"], description: "The insurer's proposal form is filled and submitted." },
  { key: "ins_underwriting", name: "Underwriting / medicals", order: 10, ownerRole: "sales", requiredFields: [], slaDays: 15,
    allowedActions: ["track_medicals"], description: "Medicals and insurer questions." },
  { key: "ins_issued", name: "Policy issued", order: 11, ownerRole: "sales", requiredFields: [], slaDays: 3,
    allowedActions: ["record_policy"], description: "Done when the issued policy is recorded on the client." },
  { key: "gen_executed", name: "Executed", order: 12, ownerRole: "back_office", requiredFields: [], slaDays: 7,
    allowedActions: ["record_execution"], description: "The account is opened or the investment made." },
  // General & health insurance (Zoho "Insurance" blueprint).
  { key: "gi_documents", name: "Documents", order: 20, ownerRole: "sales", requiredFields: [], slaDays: 3,
    allowedActions: ["docs_requested", "docs_received"], description: "Ask the client for the documents (an upload link) and receive them." },
  { key: "gi_quotation", name: "Quotation prepared", order: 21, ownerRole: "sales", requiredFields: [], slaDays: 2,
    allowedActions: ["quotes_ready"], description: "Quotes from the insurers: premium and cover." },
  { key: "gi_review", name: "Quotation reviewed with client", order: 22, ownerRole: "sales", requiredFields: [], slaDays: 5,
    allowedActions: ["quote_chosen"], description: "The client picks a quote — or it is lost (not qualified)." },
  { key: "gi_boe", name: "Proposal with back office", order: 23, ownerRole: "back_office", requiredFields: [], slaDays: 2,
    allowedActions: ["proposal_ready"], description: "The back office fills the proposal." },
  { key: "gi_payment", name: "Payment collected", order: 24, ownerRole: "sales", requiredFields: [], slaDays: 3,
    allowedActions: ["payment_collected"], description: "Premium collected: mode, amount and date." },
  { key: "gi_insurer", name: "With insurer", order: 25, ownerRole: "back_office", requiredFields: [], slaDays: 7,
    allowedActions: ["policy_issued"], description: "The insurer processes it. Done when the policy is issued — it is then recorded on the client." },
  { key: "gi_verify", name: "Policy verified", order: 26, ownerRole: "back_office", requiredFields: [], slaDays: 2,
    allowedActions: ["policy_verified"], description: "Check the issued policy. An excess premium becomes a refund task." },
  { key: "gi_sent", name: "Policy sent to client", order: 27, ownerRole: "sales", requiredFields: [], slaDays: 2,
    allowedActions: ["policy_sent"], description: "Upload the policy PDF and send it to the client — then it is won." },
  // Life insurance (Zoho "LI" blueprint: LIC or a private insurer).
  { key: "li_documents", name: "Info mail & documents", order: 30, ownerRole: "sales", requiredFields: [], slaDays: 3,
    allowedActions: ["docs_requested", "docs_received"], description: "Send the client the information and an upload link, and receive the documents." },
  { key: "li_quotation", name: "Quotation & eligibility", order: 31, ownerRole: "sales", requiredFields: [], slaDays: 5,
    allowedActions: ["quote_eligibility"], description: "Insurer, plan, sum assured and premium; the client is eligible." },
  { key: "li_submitted", name: "Proposal submitted", order: 32, ownerRole: "back_office", requiredFields: [], slaDays: 3,
    allowedActions: ["proposal_submitted"], description: "LIC (online or offline) or the private insurer's software: the proposal / application number." },
  { key: "li_medicals", name: "Medical reports", order: 33, ownerRole: "back_office", requiredFields: [], slaDays: 15,
    allowedActions: ["medicals_done"], description: "The medical tests the insurer asked for, with their dates." },
  { key: "li_decision", name: "Insurer decision", order: 34, ownerRole: "back_office", requiredFields: [], slaDays: 15,
    allowedActions: ["policy_issued", "declined", "withdrawn", "postponed"],
    description: "Issued (recorded on the client), declined, withdrawn — or postponed to a revisit date." },
  { key: "li_post_issue", name: "Post-issue", order: 35, ownerRole: "back_office", requiredFields: [], slaDays: 5,
    allowedActions: ["post_issue_done"], description: "Data entry in the software, app registration (LIC) and the policy with the client — then it is won." },
  // The ends come last by order: the engine reads the last step as the journey's end.
  { key: "won", name: "Won — held with us", order: 40, ownerRole: "sales", requiredFields: [], allowedActions: [],
    flavour: "terminal_success" },
  { key: "lost", name: "Lost", order: 41, ownerRole: "sales", requiredFields: [], allowedActions: [],
    flavour: "terminal_failure" },
];

/** The two insurance journeys (flag "insuranceJourneys"). */
export type InsuranceJourney = "ins_general" | "ins_life";
export const INSURANCE_JOURNEYS_FLAG = "insuranceJourneys";

export const INSURANCE_JOURNEY_PATHS: Record<InsuranceJourney, OpportunityStageKey[]> = {
  ins_general: ["identified", "gi_documents", "gi_quotation", "gi_review", "gi_boe", "gi_payment", "gi_insurer", "gi_verify", "gi_sent", "won"],
  ins_life: ["identified", "li_documents", "li_quotation", "li_submitted", "li_medicals", "li_decision", "li_post_issue", "won"],
};

/** Which insurance journey a product opens on: life cover, or everything else. */
export const insuranceJourneyFor = (product: string): InsuranceJourney =>
  product === "life_insurance" ? "ins_life" : "ins_general";

/** The journey an opportunity was opened on (null = the standard path of its pipeline). */
export function journeyOf(opp: { stepDetails?: unknown }): InsuranceJourney | null {
  const j = (opp.stepDetails as Record<string, { variant?: unknown }> | null | undefined)?._journey?.variant;
  return j === "ins_general" || j === "ins_life" ? j : null;
}

/** The stages this opportunity walks, in order. */
export function pathOf(opp: { pipeline: string; stepDetails?: unknown }): OpportunityStageKey[] {
  const j = journeyOf(opp);
  return j ? INSURANCE_JOURNEY_PATHS[j] : OPPORTUNITY_PATHS[opp.pipeline as OpportunityPipeline] ?? OPPORTUNITY_PATHS.general;
}

export function nextFor(opp: { pipeline: string; stepDetails?: unknown }, current: string): OpportunityStageKey | null {
  const path = pathOf(opp);
  const i = path.indexOf(current as OpportunityStageKey);
  return i < 0 || i >= path.length - 1 ? null : path[i + 1];
}

/** The step before `current` on an insurance journey (Move back); null elsewhere or at the start. */
export function previousFor(opp: { pipeline: string; stepDetails?: unknown }, current: string): OpportunityStageKey | null {
  if (!journeyOf(opp)) return null;
  const path = pathOf(opp);
  const i = path.indexOf(current as OpportunityStageKey);
  return i > 0 && path[i] !== "won" ? path[i - 1] : null;
}

/** The stages an opportunity of each pipeline walks, in order. */
export const OPPORTUNITY_PATHS: Record<OpportunityPipeline, OpportunityStageKey[]> = {
  mf: ["identified", "discussion", "suitability", "proposal", "accepted", "mf_transaction", "txn_review", "rta_check", "won"],
  insurance: ["identified", "discussion", "suitability", "proposal", "accepted", "ins_proposal_form", "ins_underwriting", "ins_issued", "won"],
  general: ["identified", "discussion", "proposal", "accepted", "gen_executed", "won"],
};

/** Every forward edge of every path, plus open stage → lost. */
export function opportunityTransitions(): Array<{ from: string; to: string; name: string }> {
  const seen = new Set<string>();
  const out: Array<{ from: string; to: string; name: string }> = [];
  const name = (k: string) => OPPORTUNITY_STAGES.find((s) => s.key === k)?.name ?? k;
  for (const path of Object.values(OPPORTUNITY_PATHS)) {
    for (let i = 0; i < path.length - 1; i++) {
      const key = `${path[i]}>${path[i + 1]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ from: path[i], to: path[i + 1], name: name(path[i + 1]) });
    }
  }
  // The insurance journeys: forward, and one step back from each (Move back).
  for (const path of Object.values(INSURANCE_JOURNEY_PATHS)) {
    for (let i = 0; i < path.length - 1; i++) {
      for (const [from, to, label] of [[path[i], path[i + 1], name(path[i + 1])], [path[i + 1], path[i], `Back to ${name(path[i])}`]] as const) {
        if (to === "won" && from !== path[path.length - 2]) continue;
        if (from === "won") continue;
        const key = `${from}>${to}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ from, to, name: label });
      }
    }
  }
  // A rejected transaction goes back to be placed again (the RTA check only follows an approval).
  out.push({ from: "txn_review", to: "mf_transaction", name: "Transaction rejected — place again" });
  for (const s of OPPORTUNITY_STAGES) {
    if (s.key === "won" || s.key === "lost") continue;
    out.push({ from: s.key, to: "lost", name: "Lost" });
  }
  return out;
}

export function nextStage(pipeline: OpportunityPipeline, current: string): OpportunityStageKey | null {
  const path = OPPORTUNITY_PATHS[pipeline];
  const i = path.indexOf(current as OpportunityStageKey);
  if (i < 0 || i >= path.length - 1) return null;
  return path[i + 1];
}

export function stageName(key: string): string {
  return OPPORTUNITY_STAGES.find((s) => s.key === key)?.name ?? key;
}

/** The step right after "Client accepted" — entering it needs the client's approval of the proposal. */
export const AFTER_ACCEPTED: ReadonlySet<string> = new Set(["mf_transaction", "ins_proposal_form", "gen_executed"]);

export const isClosedStage = (key: string) => key === "won" || key === "lost";
