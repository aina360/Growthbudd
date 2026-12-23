/**
 * FinFreedom33 LLP's Zoho CRM → Aina: the pure half of the API pull (2026-12-23). No I/O.
 *
 * The CRM reads Zoho's Records API itself (engine.ts), module by module, and keeps every record's
 * JSON in `zoho_records`. This file decides WHAT to ask for and HOW to file what comes back:
 *
 *  - Zoho allows 50 fields in one call, so a wide module (Contacts has ~100) is read in field
 *    groups, each paged to the end, and the pieces are merged on the record id.
 *  - Which Zoho contact / lead a record belongs to (what the client page lists it under).
 *  - Zoho's own answers: a page of records, the next page token, the daily-limit error.
 *
 * Zoho is only ever READ: every call here is a GET (or COQL, a read).
 */

/** The modules the pull reads, in the order they are loaded into Aina. */
export type PullModule = {
  /** Zoho API name. */
  api: string;
  /** What the firm calls it in Zoho. */
  label: string;
  /** Approximate count in Zoho on 2026-12-23, to show progress against. */
  expected?: number;
};

export const FF33_PULL_MODULES: PullModule[] = [
  { api: "Contacts", label: "Clients (Contacts)", expected: 6545 },
  { api: "Leads", label: "Leads", expected: 192 },
  { api: "Products", label: "Products (schemes)", expected: 1447 },
  { api: "Vendors", label: "Associates (Vendors)", expected: 17 },
  { api: "RTA_Folios", label: "Folios (RTA Folios)", expected: 17399 },
  { api: "Risk_Profiles", label: "Risk Profiles", expected: 5464 },
  { api: "Client_Reviews", label: "Client Reviews", expected: 1295 },
  { api: "Deals", label: "Trxs Flows (Deals)", expected: 7601 },
  { api: "Tasks", label: "Tasks", expected: 13677 },
  { api: "Events", label: "Meetings (Events)", expected: 4841 },
  { api: "Calls", label: "Calls", expected: 6040 },
  { api: "Quotes", label: "Proposals (Quotes)", expected: 203 },
  { api: "Cases", label: "Cases", expected: 3 },
  { api: "Feedbacks", label: "Feedbacks", expected: 6 },
  { api: "Notes", label: "Notes", expected: 2500 },
];

export const PULL_MODULE_NAMES = FF33_PULL_MODULES.map((m) => m.api);

/** Zoho's limit on `fields` in one list call. */
export const MAX_FIELDS_PER_CALL = 50;
export const PAGE_SIZE = 200;

export type FieldMeta = { api_name?: unknown; data_type?: unknown; json_type?: unknown; field_read_only?: unknown; custom_field?: unknown };

/** Field types a list call cannot return or that carry no data worth keeping. */
const SKIP_TYPES = new Set(["profileimage", "ownerlookup_unused"]);
/** System fields (api names ending "__s") worth keeping. */
const KEEP_SYSTEM = new Set(["Record_Status__s"]);

/** The field names to ask for: every readable field except pure system noise. */
export function readableFields(meta: FieldMeta[]): string[] {
  const out: string[] = [];
  for (const f of meta) {
    const name = typeof f.api_name === "string" ? f.api_name : "";
    if (!name || name === "id") continue;
    if (name.endsWith("__s") && !KEEP_SYSTEM.has(name)) continue;
    if (SKIP_TYPES.has(String(f.data_type))) continue;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

/** Fields in groups of at most `size` (default 50), in a stable order. */
export function fieldGroups(fields: readonly string[], size = MAX_FIELDS_PER_CALL): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < fields.length; i += size) out.push(fields.slice(i, i + size));
  return out;
}

export type ListAnswer = { records: Array<Record<string, unknown>>; more: boolean; nextToken: string | null };

/** A Zoho list answer → its records, whether there is more, and the next page token. */
export function parseListAnswer(status: number, json: any): ListAnswer {
  if (status === 204 || !json) return { records: [], more: false, nextToken: null };
  const records = Array.isArray(json.data) ? (json.data as Array<Record<string, unknown>>).filter((r) => r && typeof r === "object") : [];
  const more = json.info?.more_records === true;
  const nextToken = typeof json.info?.next_page_token === "string" && json.info.next_page_token ? json.info.next_page_token : null;
  return { records, more, nextToken };
}

/** Zoho record ids are digits; a record without one cannot be filed. */
export function recordId(r: Record<string, unknown>): string {
  const v = r.id;
  const s = typeof v === "string" || typeof v === "number" ? String(v).replace(/^zcrm_/i, "") : "";
  return /^\d+$/.test(s) ? s : "";
}

const lookupId = (v: unknown): string => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return "";
  const id = (v as { id?: unknown }).id;
  return typeof id === "string" && /^\d{6,}$/.test(id) ? id : "";
};

/** The field that names the client (or lead) a record belongs to, by module. */
const CLIENT_FIELDS: Record<string, string[]> = {
  Contacts: [],
  Leads: [],
  Deals: ["Contact_Name", "Family_Head"],
  Tasks: ["Who_Id", "What_Id"],
  Events: ["Who_Id", "What_Id"],
  Calls: ["Who_Id", "What_Id"],
  Risk_Profiles: ["Client", "Clients", "Client_Name"],
  Client_Reviews: ["Client", "Client_Name"],
  RTA_Folios: ["Client_Name", "Client"],
  Quotes: ["Contact_Name"],
  Cases: ["Related_To", "Contact_Name", "Client_Name"],
  Feedbacks: ["Client_Name"],
  Notes: ["Parent_Id"],
};

/** The Zoho contact / lead ids a record hangs on. Which of the two it is, the load finds out by looking both up. */
export function linkIds(module: string, r: Record<string, unknown>): { clientZohoId: string | null; leadZohoId: string | null } {
  if (module === "Contacts") return { clientZohoId: recordId(r) || null, leadZohoId: null };
  if (module === "Leads") return { clientZohoId: null, leadZohoId: recordId(r) || null };
  for (const f of CLIENT_FIELDS[module] ?? []) {
    const id = lookupId(r[f]);
    if (id) return { clientZohoId: id, leadZohoId: null };
  }
  return { clientZohoId: null, leadZohoId: null };
}

/** A record's Modified_Time as a Date, or null. */
export function modifiedAt(r: Record<string, unknown>): Date | null {
  const v = r.Modified_Time;
  if (typeof v !== "string") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The `If-Modified-Since` value (RFC 3339) that asks Zoho only for what changed after `since`; undefined for a first pull. */
export function ifModifiedSince(since: Date | null | undefined): string | undefined {
  if (!since) return undefined;
  // A minute of overlap, so a record saved while the last pull ran is never missed.
  return new Date(since.getTime() - 60_000).toISOString().replace(/\.\d{3}Z$/, "+00:00");
}

/** Which module a pull-state row belongs to: the pull cursor is (field group, page token). */
export type PullCursor = { fieldGroup: number; pageToken: string | null; pageNo: number };

/**
 * Where the pull goes after a page: the next page of the same group, the first page of the next
 * group, or done.
 */
export function nextCursor(cur: PullCursor, groups: number, ans: ListAnswer): PullCursor | "done" {
  if (ans.more && ans.nextToken) return { fieldGroup: cur.fieldGroup, pageToken: ans.nextToken, pageNo: cur.pageNo + 1 };
  if (cur.fieldGroup + 1 < groups) return { fieldGroup: cur.fieldGroup + 1, pageToken: null, pageNo: 0 };
  return "done";
}

/** How far a module's pull is, 0..1, from the records filed against what Zoho is expected to hold. */
export function pullProgress(pulled: number, expected: number | undefined, done: boolean): number | null {
  if (done) return 1;
  if (!expected || expected <= 0) return null;
  return Math.min(0.99, pulled / expected);
}
