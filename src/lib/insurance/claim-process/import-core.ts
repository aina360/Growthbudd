/**
 * Claims from a spreadsheet: which column is which field, and one row as a
 * claim. The columns are those of the team's old CRM, so a row goes through the
 * same reading as a claim brought from there (lib/imports/wca/map.ts).
 */

import { mapWcaClaim, type WcaClaim } from "@/lib/imports/wca/map";
import { isoDate } from "@/lib/imports/zoho/values";

type Kind = "text" | "date" | "number";
/** key (as the old CRM names it), label, kind, the headings seen for it. */
const FIELDS: Array<[string, string, Kind, string[]]> = [
  ["client_name", "Insured name", "text", ["client name", "customer name", "insured", "proposer name", "proposer"]],
  ["claim_title", "Claim title", "text", ["wcfw claim", "title", "subject", "claim name"]],
  ["claim_category", "Claim category", "text", ["category"]],
  ["policy_no", "Policy no.", "text", ["policy number"]],
  ["company_name", "Insurance company", "text", ["company name", "insurer", "company"]],
  ["policy_type", "Policy type", "text", []],
  ["claim_no", "Claim no.", "text", ["claim number"]],
  ["intimation_no", "Intimation no.", "text", ["claim intimation no", "intimation number"]],
  ["intimation_date", "Intimation date", "date", ["claim intimation date"]],
  ["claim_date", "Claim date", "date", []],
  ["status", "Status", "text", ["claim status"]],
  ["claim_type", "Claim type", "text", ["type", "claim mode"]],
  ["claim_amount", "Claimed amount", "number", ["claim amount"]],
  ["approved_amount", "Approved amount", "number", []],
  ["approval_date", "Approval date", "date", ["approved on"]],
  ["settlement_amount", "Settled amount", "number", ["settlement amount"]],
  ["settlement_date", "Settlement date", "date", ["settled on"]],
  ["deduction", "Deduction", "number", ["deductions"]],
  ["owner", "Claim owner", "text", ["wcfw claim owner", "rm"]],
  ["patient_name", "Patient", "text", ["patient name"]],
  ["hospital_name", "Hospital / garage", "text", ["hospital name", "hospital"]],
  ["doctor_name", "Doctor", "text", ["doctor name"]],
  ["admission_date", "Admission date", "date", ["date of admitted", "admit date", "date of admission"]],
  ["discharge_date", "Discharge date", "date", ["date of discharge"]],
  ["vehicle_no", "Vehicle no.", "text", ["vehicle number", "registration no", "reg no"]],
  ["file_received_date", "File received on", "date", ["file recieved date", "file received date", "file date"]],
  ["process_date", "Processed on", "date", ["process date", "processing date"]],
  ["department", "Department", "text", ["dept", "line of business"]],
  ["associates", "Associates", "text", ["associate"]],
  ["surveyor_name", "Surveyor", "text", ["surveyor name"]],
  ["survey_date", "Survey date", "date", []],
  ["reinspection_date", "Reinspection date", "date", []],
  ["reinspection_reason", "Reinspection reason", "text", []],
  ["delivery_location", "Delivery location", "text", []],
  ["delivery_date", "Delivery date", "date", []],
  ["currency", "Currency", "text", []],
  ["exchange_rate", "Exchange rate", "number", ["fx rate"]],
  ["pending_documents", "Pending documents", "text", ["pending documents list", "pending docs"]],
  ["required_documents", "Required documents", "text", ["documents required", "documents asked for"]],
  ["mode_of_transfer", "Paid by", "text", ["mode of transfer", "transfer mode", "payment mode"]],
  ["remarks", "Remarks", "text", ["note", "notes", "note / remarks", "description", "comments"]],
];
export const CLAIM_IMPORT_FIELDS = FIELDS.map(([key, label]) => ({ key, label }));
export const CLAIM_IMPORT_ROWS = 1000;

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Heading → field, on an exact heading only: a wrong guess loads the wrong column. Each field once. */
export function guessClaimColumns(headers: string[]): Record<string, string> {
  const out: Record<string, string> = {}, used = new Set<string>();
  for (const [key, label, , also] of FIELDS) {
    const names = [label, key, ...also].map(norm);
    const hit = names.map((x) => headers.find((h) => !out[h] && norm(h) === x)).find(Boolean);
    if (hit && !used.has(key)) { out[hit] = key; used.add(key); }
  }
  return out;
}

/** A cell as text: a real date cell in full, so a day and a month never swap. */
export function cellText(v: unknown): string {
  if (!(v instanceof Date)) return v == null ? "" : String(v).trim();
  // Read by the sheet library a few seconds short of midnight: a minute forward, then the local day.
  const d = new Date(v.getTime() + 60_000);
  return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** One row as a claim, or why it cannot be one. */
export function claimOfRow(row: Record<string, unknown>, mapping: Record<string, string>): { claim: WcaClaim } | { error: string } {
  const c: Record<string, unknown> = {};
  for (const [key, label, kind] of FIELDS) {
    const heading = Object.keys(mapping).find((h) => mapping[h] === key), v = heading ? cellText(row[heading]) : "";
    if (!v) continue;
    if (kind === "date") {
      const d = isoDate(v);
      if (!d) return { error: `${label} "${v.slice(0, 30)}" is not a date` };
      c[key] = d;
    } else if (kind === "number") {
      const n = Number(v.replace(/^\s*(rs\.?|inr|₹)\s*/i, "").replace(/[,\s]/g, "").replace(/\/-$/, ""));
      if (!Number.isFinite(n) || n < 0) return { error: `${label} "${v.slice(0, 30)}" is not an amount` };
      c[key] = n;
    } else c[key] = v.slice(0, 4000);
  }
  if (!c.client_name) return { error: "No insured name" };
  const claim = mapWcaClaim(c);
  if ((claim.status === "settled_fully" || claim.status === "settled_partially") && !(claim.settled > 0 && claim.settlementDate)) {
    return { error: "A settled claim needs the settled amount and the settlement date" };
  }
  // The old CRM's own words for a claim closed without an outcome are not this file's.
  if (claim.unclear) claim.details.recentStatus = String(c.status ?? "");
  return { claim };
}
