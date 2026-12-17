/**
 * The "Log a call" page's vocabulary (2026-12-16, every firm): a call is a
 * record of its own, like a task or a meeting, and these lists say what it
 * can hold. Pure — the form, the API, the call page and the related list all
 * read the same keys.
 *
 * A call is stored as an `activities` row (kind call / visit). The four call
 * types map onto the row's direction + status the way the rest of the CRM
 * already reads them ("no_answer" is not contact; see the activities API).
 * A SCHEDULED call is not an activity at all: it is an open task of type
 * "call" due at that time, so a call that has not happened never counts as
 * contact.
 */

export const CALL_TYPES = [
  { key: "outgoing", label: "Outgoing call" },
  { key: "incoming", label: "Incoming call" },
  { key: "missed", label: "Missed call" },
  { key: "visit", label: "Visit" },
] as const;
export type CallType = (typeof CALL_TYPES)[number]["key"];

/** Whether the call reached the client — the row's `status`. */
export const CALL_OUTCOMES = [
  { key: "answered", label: "Connected" },
  { key: "no_answer", label: "No answer" },
  { key: "busy", label: "Busy" },
  { key: "left_voicemail", label: "Left voicemail" },
  { key: "failed", label: "Wrong number" },
] as const;
export const VISIT_OUTCOMES = [
  { key: "completed", label: "Met the client" },
  { key: "no_show", label: "Client not available" },
] as const;

export const CALL_PURPOSES = [
  { key: "review", label: "Portfolio review" },
  { key: "new_investment", label: "New investment" },
  { key: "sip", label: "SIP" },
  { key: "redemption", label: "Redemption / withdrawal" },
  { key: "kyc_documents", label: "KYC / documents" },
  { key: "insurance", label: "Insurance" },
  { key: "service", label: "Service request" },
  { key: "follow_up", label: "Follow-up" },
  { key: "greeting", label: "Greeting" },
  { key: "other", label: "Other" },
] as const;

export const CALL_RESULTS = [
  { key: "interested", label: "Interested" },
  { key: "not_interested", label: "Not interested" },
  { key: "call_back_later", label: "Call back later" },
  { key: "info_shared", label: "Information shared" },
  { key: "work_done", label: "Work done" },
  { key: "other", label: "Other" },
] as const;

export const CALL_PURPOSE_KEYS = CALL_PURPOSES.map((p) => p.key) as unknown as [string, ...string[]];
export const CALL_RESULT_KEYS = CALL_RESULTS.map((p) => p.key) as unknown as [string, ...string[]];

const find = (list: readonly { key: string; label: string }[], key: string | null | undefined) =>
  key ? list.find((x) => x.key === key)?.label ?? null : null;

export const purposeLabel = (k: string | null | undefined) => find(CALL_PURPOSES, k);
export const resultLabel = (k: string | null | undefined) => find(CALL_RESULTS, k);
export const outcomeLabel = (k: string | null | undefined) => find([...CALL_OUTCOMES, ...VISIT_OUTCOMES], k);

/** How a call type is stored. A missed call is an incoming one nobody answered. */
export function storedCall(type: CallType, outcome: string | null): {
  kind: "call" | "visit";
  direction: "outbound" | "inbound" | null;
  status: string | null;
} {
  if (type === "visit") return { kind: "visit", direction: null, status: outcome || "completed" };
  if (type === "missed") return { kind: "call", direction: "inbound", status: "no_answer" };
  return { kind: "call", direction: type === "incoming" ? "inbound" : "outbound", status: outcome || "answered" };
}

/** The call type a stored row reads as — the inverse of storedCall. */
export function callTypeOf(row: { kind: string; direction: string | null; status: string | null }): CallType {
  if (row.kind === "visit") return "visit";
  if (row.direction === "inbound" && row.status === "no_answer") return "missed";
  return row.direction === "inbound" ? "incoming" : "outgoing";
}

export const callTypeLabel = (t: CallType) => CALL_TYPES.find((x) => x.key === t)?.label ?? "Call";

/** What Zoho's free-text Call Result gets: the client's answer, else whether it connected. */
export function zohoCallResult(row: { status: string | null; result: string | null }): string | null {
  return resultLabel(row.result) ?? outcomeLabel(row.status);
}
