/**
 * The Approvals page's kinds, and how each is decided. Plain module: the
 * server loader (load.ts) and the client list both use it.
 *
 * Deciding always goes through the route the record's own screen uses, so the
 * rules, notifications and audit trail are the same wherever the button is.
 */

export type ApprovalKind =
  | "task"
  | "leave"
  | "correction"
  | "claim"
  | "incentive"
  | "tax_proof"
  | "template"
  | "campaign"
  | "transaction";

/** In filter-chip order. */
export const APPROVAL_KINDS: { key: ApprovalKind; label: string; plural: string }[] = [
  { key: "task", label: "Task", plural: "Tasks" },
  { key: "transaction", label: "Transaction", plural: "Transactions" },
  { key: "leave", label: "Leave", plural: "Leave" },
  { key: "correction", label: "Attendance correction", plural: "Attendance corrections" },
  { key: "claim", label: "Claim", plural: "Claims" },
  { key: "incentive", label: "Incentive", plural: "Incentives" },
  { key: "tax_proof", label: "Tax proof", plural: "Tax proofs" },
  { key: "template", label: "Message template", plural: "Message templates" },
  { key: "campaign", label: "Campaign", plural: "Campaigns" },
];

export type ApprovalItem = {
  kind: ApprovalKind;
  /** The record the decide route takes. */
  id: string;
  /** Who asked, when known. */
  who: string | null;
  title: string;
  /** The record's own page, where it has one. */
  href?: string;
  /** Waiting since (ISO). */
  at: string;
  /** Short facts: dates, amounts, the reason given. */
  facts: string[];
  /** A tax proof is one item inside a declaration. */
  proof?: { key: string; amount: number };
};

/** One row on the page. The time is part of it, so a record sent for approval again is a new row. */
export const approvalKey = (i: ApprovalItem) => `${i.kind}:${i.id}:${i.proof?.key ?? ""}:${i.at}`;

/** Does this kind's route take a reason for a rejection, and does it insist on one? */
export const REJECT_REASON: Record<ApprovalKind, { ask: "required" | "optional" | "none"; maxLength: number }> = {
  task: { ask: "optional", maxLength: 2000 },
  leave: { ask: "optional", maxLength: 2000 },
  correction: { ask: "optional", maxLength: 2000 },
  claim: { ask: "required", maxLength: 300 },
  incentive: { ask: "required", maxLength: 300 },
  tax_proof: { ask: "optional", maxLength: 300 },
  template: { ask: "required", maxLength: 1000 },
  campaign: { ask: "none", maxLength: 0 },
  transaction: { ask: "required", maxLength: 1000 },
};

export type Decision = "approve" | "reject";
export type DecideRequest = { url: string; method: "PATCH" | "POST"; body: Record<string, unknown> };

/** The call that decides one item: always the existing route. */
export function decideRequest(item: Pick<ApprovalItem, "kind" | "id" | "proof">, decision: Decision, reason?: string): DecideRequest {
  const why = reason?.trim() || undefined;
  switch (item.kind) {
    case "task":
      return { url: `/api/tasks/${item.id}`, method: "PATCH", body: { approvalAction: decision, approvalNote: why } };
    case "leave":
      return { url: `/api/leave-applications/${item.id}`, method: "PATCH", body: { action: decision, decisionNotes: why } };
    case "correction":
      return { url: `/api/attendance/regularizations/${item.id}`, method: "PATCH", body: { action: decision, decisionNotes: why } };
    case "claim":
      return { url: `/api/payroll/claims/${item.id}`, method: "PATCH", body: { action: decision, note: why } };
    case "incentive":
      return { url: `/api/payroll/incentives/statements/${item.id}`, method: "PATCH", body: { action: decision, note: why } };
    case "tax_proof": {
      if (!item.proof) throw new Error("This tax proof is incomplete.");
      const { key, amount } = item.proof;
      return {
        url: `/api/payroll/declarations/${item.id}`,
        method: "PATCH",
        body: { proofs: { [key]: { status: decision === "approve" ? "verified" : "rejected", amount, note: why } } },
      };
    }
    case "template":
      return { url: `/api/templates/${item.id}/${decision}`, method: "POST", body: decision === "reject" ? { reason: why } : {} };
    case "campaign":
      return { url: `/api/campaigns/${item.id}`, method: "PATCH", body: { approvalStatus: decision === "approve" ? "approved" : "rejected" } };
    case "transaction":
      return { url: `/api/opportunities/${item.id}/transaction-review`, method: "POST", body: { decision, remarks: why } };
  }
}
