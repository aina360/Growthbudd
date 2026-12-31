/**
 * What to tell the person when the Business Entry API refuses a save.
 * The API answers `{ error: "invalid body", issues: [{ path, message }] }`;
 * "invalid body" alone does not say which box to fix.
 */

type Issue = { path?: Array<string | number>; message?: string };

const FIELD: Record<string, string> = {
  clientName: "Client", businessDate: "Business date", schemeName: "Scheme", amount: "Amount",
  frequency: "Frequency", sipDate: "SIP date", sipStartDate: "SIP start date", sipReminderDate: "SIP reminder date", txnType: "Type", assetClass: "Asset class",
  sipPauseMonths: "SIP Pause (Months)", sipPauseDate: "Pause Date",
  pan: "PAN", folioNo: "Folio no.", preferredBank: "Preferred bank", clientBank: "Bank", notes: "Notes", platform: "Platform", status: "Status",
};

export function failureReason(j: { error?: string; issues?: Issue[] } | null | undefined): string {
  const first = j?.issues?.[0];
  if (!first) return j?.error ?? "Could not save entry";
  const path = first.path ?? [];
  const field = String(path[path.length - 1] ?? "");
  const li = path[0] === "lines" && typeof path[1] === "number" ? path[1] + 1 : null;
  const label = FIELD[field] ?? field;
  const msg = first.message && first.message !== "Invalid input" ? first.message : `${label} is not valid`;
  // A message that already names its field ("SIP date must be…") is not prefixed twice.
  const named = label && msg.toLowerCase().startsWith(label.toLowerCase());
  const where = li ? `Scheme ${li}: ` : "";
  return `${where}${named || !label ? msg : `${label} — ${msg}`}`;
}
