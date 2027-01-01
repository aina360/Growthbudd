/**
 * Fields a person can ADD as a column on Business Entries, beyond the ones the
 * table draws by default. The list is code (one place), each field an
 * expression over `e` (business_entries), `i` (the client), `f` (the family),
 * `b` (the client's branch), `rm` (the client's RM), `cb` (who entered it) and
 * the entry's lines: static text, never user input. A key a cookie names that
 * is not here is dropped, so nothing outside this list can be asked for.
 *
 * Values come back as display text (dates in India time).
 */
import { sql, type SQL } from "drizzle-orm";
import { ENTRY_ASSOCIATE_FLAG, ENTRY_BUSINESS_TYPE_FLAG, ENTRY_TXN_TYPE_FLAG, businessTypeSql } from "@/lib/business/entry-options";
import { formatINR } from "@/lib/utils";
import type { ExtraFieldDef } from "./types";

type Def = ExtraFieldDef & {
  expr: string;
  /** The licence field that withholds it. */
  gate?: string;
  /** Only at a firm that records it on the entry. */
  flag?: string;
  /** Raw number text, shown as rupees. */
  inr?: boolean;
};

const DAY = (e: string) => `to_char(${e}, 'DD Mon YYYY')`;
const TS = (e: string) => `to_char(${e} AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY')`;
/** One line value across the entry: each distinct one once. */
const LINES = (c: string) => `(SELECT string_agg(DISTINCT NULLIF(l.${c}, ''), ', ') FROM business_entry_lines l WHERE l.entry_id = e.id)`;

export const BUSINESS_ENTRY_EXTRA_FIELDS: Def[] = [
  // Client
  { key: "pan", label: "PAN", group: "Client", expr: "COALESCE(NULLIF(e.pan, ''), replace(i.pan, 'MINOR:', ''))", gate: "pan" },
  { key: "phone", label: "Mobile", group: "Client", expr: "i.phone", gate: "phone" },
  { key: "email", label: "Email", group: "Client", expr: "i.email", gate: "email" },
  { key: "family", label: "Family", group: "Client", expr: "f.family_name" },
  { key: "category", label: "Client category", group: "Client", expr: "i.segment_tag" },
  { key: "branch", label: "Branch", group: "Client", expr: "b.name" },
  { key: "client_rm", label: "Client's RM", group: "Client", expr: "rm.name" },
  // Entry
  { key: "amc", label: "AMC / company", group: "Entry", expr: `COALESCE(NULLIF(e.amc_name, ''), ${LINES("amc_name")})` },
  { key: "scheme_names", label: "Scheme names", group: "Entry", expr: LINES("scheme_name") },
  { key: "folio", label: "Folio no.", group: "Entry", expr: `COALESCE(NULLIF(e.folio_no, ''), ${LINES("folio_no")})` },
  { key: "platform", label: "Platform", group: "Entry", expr: "NULLIF(e.platform, '')" },
  { key: "txn_type", label: "Transaction type", group: "Entry", expr: "initcap(e.transaction_type)", flag: ENTRY_TXN_TYPE_FLAG },
  { key: "business_type", label: "Business type", group: "Entry", expr: businessTypeSql("e.business_type"), flag: ENTRY_BUSINESS_TYPE_FLAG },
  { key: "associate", label: "Associate name", group: "Entry", expr: "NULLIF(e.associate_name, '')", flag: ENTRY_ASSOCIATE_FLAG },
  { key: "cheque_no", label: "Cheque no.", group: "Entry", expr: "NULLIF(e.cheque_no, '')", flag: "businessEntryPhysical" },
  { key: "cheque_date", label: "Cheque date", group: "Entry", expr: DAY("e.cheque_date"), flag: "businessEntryPhysical" },
  { key: "liquid_net", label: "Net into liquid", group: "Entry", expr: "NULLIF(e.liquid_net, 0)::text", inr: true },
  { key: "notes", label: "Notes", group: "Entry", expr: "NULLIF(e.notes, '')" },
  // Record
  { key: "entered_by", label: "Entered by", group: "Record", expr: "cb.name" },
  { key: "entered_on", label: "Entered on", group: "Record", expr: TS("e.created_at") },
  { key: "updated", label: "Last updated", group: "Record", expr: TS("e.updated_at") },
  { key: "emailed", label: "Emailed on", group: "Record", expr: TS("e.emailed_at") },
];

const BY_KEY = new Map(BUSINESS_ENTRY_EXTRA_FIELDS.map((f) => [f.key, f]));

/** Fields offered at this firm: the list, minus what its licence withholds or it does not record. */
export function businessEntryExtraOptions(allowed: (field: string) => boolean, on: (flag: string) => boolean): ExtraFieldDef[] {
  return BUSINESS_ENTRY_EXTRA_FIELDS
    .filter((f) => (!f.gate || allowed(f.gate)) && (!f.flag || on(f.flag)))
    .map(({ key, label, group }) => ({ key, label, group }));
}

/**
 * Values of the chosen fields for these entries: `{ [entryId]: { [fieldKey]: text } }`.
 * `clientSql` is the viewer's client scope over `i`: their own entry for a client
 * outside their book shows nothing of that client's record.
 */
export async function loadBusinessEntryExtra(
  tx: { execute: (q: any) => Promise<{ rows: any[] }> },
  ids: string[],
  keys: string[],
  clientSql: SQL,
): Promise<Record<string, Record<string, string>>> {
  const fields = keys.filter((k) => BY_KEY.has(k));
  if (!ids.length || !fields.length) return {};
  const cols = fields.map((k, n) => sql`(${sql.raw(BY_KEY.get(k)!.expr)}) AS ${sql.raw(`"c${n}"`)}`);
  const res = await tx.execute(sql`
    SELECT e.id, ${sql.join(cols, sql`, `)}
    FROM business_entries e
    LEFT JOIN investors i ON i.id = e.investor_id AND ${clientSql}
    LEFT JOIN families f ON f.id = i.family_id
    LEFT JOIN branches b ON b.id = i.branch_id
    LEFT JOIN users rm ON rm.id = i.rm_id
    LEFT JOIN users cb ON cb.id = e.created_by_id
    WHERE e.id IN (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})
  `);
  const out: Record<string, Record<string, string>> = {};
  for (const r of res.rows as Array<Record<string, unknown>>) {
    const o: Record<string, string> = {};
    fields.forEach((k, n) => {
      const v = r[`c${n}`];
      if (v == null || String(v).trim() === "") return;
      o[k] = BY_KEY.get(k)!.inr ? formatINR(Number(v)) : String(v);
    });
    out[String(r.id)] = o;
  }
  return out;
}
