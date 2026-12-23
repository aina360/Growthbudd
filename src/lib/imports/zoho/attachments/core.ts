/**
 * Pure rules for copying Zoho CRM attachments into Aina (We Care, 2026-12-17).
 * No I/O here — engine.ts does the Zoho calls, the storage and the database.
 *
 * Where a file goes:
 *  - a Zoho Contact's file → that client's Documents;
 *  - a Zoho Lead's file → that lead's Documents;
 *  - a Query Tracker / Task file whose record Aina imported as a task → the task;
 *  - any other record (an insurance policy, a meeting, a claim, an MF
 *    transaction …) → the Documents of the client (or lead) that record links
 *    to, labelled with where it came from.
 * A record Aina cannot place is reported, never guessed.
 */

/**
 * Zoho modules a parent record may live in, most likely first. A parent is
 * looked up in each until one holds it (COQL `id in (…)`, 50 ids a call).
 */
export const CANDIDATE_MODULES = [
  "Contacts", "Insurance", "Query_Tracker", "Leads", "Events", "Tasks", "Calls",
  "WCFW_Claim", "Personal_Claim", "WCA_Insurance", "MF_Transaction", "Mutual_Fund",
  "SIP_Reject", "SIP_Rejection", "SWP", "SWP_STP", "Direct_Equity", "Equity",
  "Risk_Profiles", "MF_Folios", "MF_HOLDINGS", "NSE_Order", "Deals", "Accounts",
  "Prospect", "Cases", "Expense_Tracking", "Learning", "Education_Session",
  "Target_Tracker", "Outsite_switch_to_OurCode", "Inventory_Management",
  "Office_Inventory", "EUIN_Tracker", "AMC_Empanelments", "Scheme_List",
  "Portfolio_Sync_Control", "Products", "Vendors", "Quotes", "Sales_Orders",
  "Purchase_Orders", "Invoices", "Campaigns", "Solutions",
  // FinFreedom33 (2026-12-23): its own modules — their files hang on the client through the record's lookup.
  "Client_Reviews", "RTA_Folios", "Feedbacks",
] as const;

/** Zoho modules whose records Aina imported as tasks (meta.zohoId). */
export const TASK_MODULES = new Set(["Query_Tracker", "Tasks"]);

/** Readable name of a Zoho module for a document's description. */
export const MODULE_LABELS: Record<string, string> = {
  Contacts: "Client",
  Leads: "Lead",
  Insurance: "Insurance",
  Query_Tracker: "Query",
  Events: "Meeting",
  Tasks: "Task",
  Calls: "Call",
  WCFW_Claim: "Claim",
  Personal_Claim: "Claim",
  WCA_Insurance: "Insurance",
  MF_Transaction: "MF transaction",
  Mutual_Fund: "Mutual fund",
  SIP_Reject: "SIP rejection",
  SIP_Rejection: "SIP rejection",
  Risk_Profiles: "Risk profile",
  NSE_Order: "NSE order",
  Deals: "Deal",
  Client_Reviews: "Client review",
  RTA_Folios: "Folio",
  Feedbacks: "Feedback",
};

export function moduleLabel(module: string): string {
  return MODULE_LABELS[module] ?? module.replace(/_/g, " ");
}

/** Largest file copied; anything bigger is reported. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** Max ids in one COQL `in (…)`. */
export const COQL_IN_MAX = 50;

/**
 * Every lookup ({ id, name }) on a Zoho record, including those inside
 * subforms — the ids are what link the record to a client or lead. The
 * record's own owner / creator / modifier are users, not clients, and are left out.
 */
export function lookupIds(record: Record<string, unknown>): string[] {
  const out = new Set<string>();
  const skip = new Set(["Owner", "Created_By", "Modified_By", "$layout_id", "Layout", "$approval", "$review_process"]);
  const visit = (v: unknown, depth: number) => {
    if (!v || depth > 3) return;
    if (Array.isArray(v)) {
      for (const x of v) visit(x, depth + 1);
      return;
    }
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.id === "string" && /^\d{6,}$/.test(o.id) && ("name" in o || "Full_Name" in o)) out.add(o.id);
      for (const [k, x] of Object.entries(o)) {
        if (skip.has(k) || k.endsWith("_By__s") || k === "Owner__s") continue;
        if (x && typeof x === "object") visit(x, depth + 1);
      }
    }
  };
  // A field that names the client (Client_Name, Contact_Name, Who_Id) is read
  // first, so a policy that also links a nominee or an associate files under
  // the policy holder.
  const entries = Object.entries(record).filter(([k, v]) => !skip.has(k) && k !== "id" && v && typeof v === "object");
  const first = (k: string) => (/client|contact|who_id|investor/i.test(k) ? 0 : 1);
  entries.sort((a, b) => first(a[0]) - first(b[0]));
  for (const [, v] of entries) visit(v, 0);
  return [...out];
}

/** Short words naming the Zoho record a file came from: "Insurance · PVT CAR · D295801723". */
export function recordLabel(module: string, record: Record<string, unknown> | null): string {
  const bits: string[] = [moduleLabel(module)];
  if (record) {
    const pick = (...keys: string[]) => {
      for (const k of keys) {
        const v = record[k];
        if (typeof v === "string" && v.trim()) return v.trim();
      }
      return null;
    };
    const title = pick("Event_Title", "Subject", "Name", "Deal_Name", "Policy", "Full_Name");
    if (title && title.toLowerCase() !== bits[0].toLowerCase()) bits.push(title);
    const ref = pick("Policy_No", "Claim_No", "Folio_No", "Folio_Number");
    if (ref) bits.push(ref);
    const when = pick("Start_DateTime", "Date", "Login_Date", "Date_MF");
    if (when) bits.push(when.slice(0, 10));
  }
  return bits.join(" · ").slice(0, 200);
}

/** A file name safe for a storage key. */
export function safeFileName(name: string): string {
  const s = (name || "attachment").replace(/[^\w.\- ()]+/g, "_").replace(/\s+/g, " ").trim();
  return (s || "attachment").slice(0, 150);
}

const MIME: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif",
  webp: "image/webp", heic: "image/heic", tif: "image/tiff", tiff: "image/tiff", bmp: "image/bmp",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv", txt: "text/plain", zip: "application/zip", mp3: "audio/mpeg", mp4: "video/mp4",
};

/** Content type from the file name when Zoho sends a generic one. */
export function contentTypeFor(name: string, fromZoho?: string | null): string {
  const z = (fromZoho ?? "").split(";")[0].trim().toLowerCase();
  if (z && z !== "application/octet-stream" && z !== "application/json" && z !== "text/html") return z;
  const ext = (name.split(".").pop() ?? "").toLowerCase();
  return MIME[ext] ?? "application/octet-stream";
}

/** Zoho's answer for "you have used up your API calls". */
export function isLimitError(status: number, body: unknown): boolean {
  if (status === 429) return true;
  const b = (body ?? {}) as { code?: unknown; data?: Array<{ code?: unknown }> };
  const code = String(b.code ?? b.data?.[0]?.code ?? "").toUpperCase();
  return code === "TOO_MANY_REQUESTS" || code === "LIMIT_EXCEEDED" || code === "API_LIMIT_EXCEEDED";
}

/** India date (YYYY-MM-DD) — the daily call budget resets at IST midnight. */
export function indiaDay(d = new Date()): string {
  return new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

/**
 * The file that a field upload (e.g. Insurance → Policy_Upload) stores: Zoho
 * lists it among the record's attachments by the row id, and serves it by its
 * File_Id__s through /files.
 */
export function fieldUploadFileId(record: Record<string, unknown>, attachmentId: string): string | null {
  for (const v of Object.values(record)) {
    if (!Array.isArray(v)) continue;
    for (const x of v) {
      const f = (x ?? {}) as { id?: unknown; File_Id__s?: unknown };
      if (f.id === attachmentId && typeof f.File_Id__s === "string") return f.File_Id__s;
    }
  }
  return null;
}

export function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}
