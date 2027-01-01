/**
 * The Business Entries list's columns, and the fields a person can ADD to it
 * ("Manage columns", flag `businessEntryColumns`). Each field is an expression
 * over `e` (business_entries), `cb` (who made it), and the client: `i`, `cu`
 * (the client's own RM), `b` (branch), `f` (family). Static text, never user
 * input; a key a cookie names that is not here is dropped.
 *
 * Values come back as display text (dates in India time). Server only: the
 * table gets the column keys and labels from the page.
 */
import { sql, type SQL } from "drizzle-orm";
import { ENTRY_ASSOCIATE_FLAG, ENTRY_TXN_TYPE_FLAG } from "@/lib/business/entry-options";
import type { ExtraFieldDef } from "./types";

export const ENTRY_COLUMNS_FLAG = "businessEntryColumns";

/** The columns the table draws on its own, in its order. */
export function entryColumns({ showLines = false, showSchemes = false, hideRm = false }: { showLines?: boolean; showSchemes?: boolean; hideRm?: boolean }) {
  return [
    { key: "date", label: "Date" },
    { key: "client", label: "Client", required: true },
    { key: "product", label: "Product" },
    { key: "schemes", label: showSchemes ? "Transaction" : showLines ? "Transactions" : "Schemes" },
    { key: "amount", label: "Amount" },
    ...(hideRm ? [] : [{ key: "rm", label: "RM" }]),
    { key: "status", label: "Status" },
    { key: "rta", label: "RTA" },
  ];
}

type Def = ExtraFieldDef & { expr: string; /** The licence's field, where it withholds one. */ gate?: string; /** Asked only by a firm with this switch. */ flag?: string };

const D = (e: string) => `to_char(${e}, 'DD Mon YYYY')`;
const TS = (e: string) => `to_char(${e} AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY')`;
const TITLE = (e: string) => `initcap(replace(${e}, '_', ' '))`;
const LINES = (col: string) => `(SELECT string_agg(DISTINCT NULLIF(l.${col}, ''), ', ') FROM business_entry_lines l WHERE l.entry_id = e.id)`;

export const ENTRY_EXTRA_FIELDS: Def[] = [
  { key: "platform", label: "Platform", group: "Entry", expr: "e.platform" },
  { key: "transaction_type", label: "Transaction Type", group: "Entry", expr: TITLE("e.transaction_type"), flag: ENTRY_TXN_TYPE_FLAG },
  { key: "associate", label: "Associate Name", group: "Entry", expr: "e.associate_name", flag: ENTRY_ASSOCIATE_FLAG },
  { key: "cheque_no", label: "Cheque number", group: "Entry", expr: "e.cheque_no", flag: "businessEntryPhysical" },
  { key: "cheque_date", label: "Cheque date", group: "Entry", expr: D("e.cheque_date"), flag: "businessEntryPhysical" },
  { key: "bank", label: "Client's bank", group: "Entry", expr: "e.client_bank", flag: "businessEntryBank" },
  { key: "notes", label: "Notes", group: "Entry", expr: "e.notes" },
  { key: "emailed_on", label: "Emailed on", group: "Entry", expr: TS("e.emailed_at") },
  { key: "created_by", label: "Created by", group: "Entry", expr: "cb.name" },
  { key: "created_on", label: "Created on", group: "Entry", expr: TS("e.created_at") },
  { key: "updated_on", label: "Last updated", group: "Entry", expr: TS("e.updated_at") },
  { key: "scheme_names", label: "Scheme names", group: "Schemes", expr: LINES("scheme_name") },
  { key: "amcs", label: "AMC", group: "Schemes", expr: `COALESCE(${LINES("amc_name")}, e.amc_name)` },
  { key: "folios", label: "Folio number", group: "Schemes", expr: `COALESCE(${LINES("folio_no")}, e.folio_no)` },
  { key: "email", label: "Client email", group: "Client", expr: "i.email", gate: "email" },
  { key: "phone", label: "Client mobile", group: "Client", expr: "i.phone", gate: "phone" },
  { key: "city", label: "City", group: "Client", expr: "i.address->>'city'", gate: "city" },
  { key: "client_rm", label: "Client's relationship manager", group: "Client", expr: "cu.name" },
  { key: "branch", label: "Branch", group: "Client", expr: "b.name" },
  { key: "family", label: "Family", group: "Client", expr: "f.family_name" },
];

const BY_KEY = new Map(ENTRY_EXTRA_FIELDS.map((f) => [f.key, f]));

/** Fields offered for this firm: the catalog, minus what its licence withholds or its form does not ask. */
export function entryExtraOptions(allowed: (field: string) => boolean, flags: Record<string, unknown> | null | undefined): ExtraFieldDef[] {
  return ENTRY_EXTRA_FIELDS
    .filter((f) => (!f.gate || allowed(f.gate)) && (!f.flag || flags?.[f.flag] === true))
    .map(({ key, label, group }) => ({ key, label, group }));
}

/**
 * Values of the chosen fields for these entries: `{ [entryId]: { [fieldKey]: text } }`.
 * `clientVisible` is the viewer's own rule over `e.investor_id`: an entry they booked for a
 * client they may not see keeps its row, without that client's details.
 */
export async function loadEntryExtra(
  tx: { execute: (q: SQL) => Promise<{ rows: unknown[] }> },
  ids: string[],
  keys: string[],
  options: readonly ExtraFieldDef[],
  clientVisible: SQL,
): Promise<Record<string, Record<string, string>>> {
  const fields = keys.filter((k) => BY_KEY.has(k) && options.some((o) => o.key === k));
  if (!ids.length || !fields.length) return {};
  const cols = fields.map((k, n) => sql`(${sql.raw(BY_KEY.get(k)!.expr)})::text AS ${sql.raw(`"c${n}"`)}`);
  const res = await tx.execute(sql`
    SELECT e.id, ${sql.join(cols, sql`, `)}
    FROM business_entries e
    LEFT JOIN users cb ON cb.id = e.created_by_id
    LEFT JOIN investors i ON i.id = e.investor_id AND ${clientVisible}
    LEFT JOIN users cu ON cu.id = i.rm_id
    LEFT JOIN branches b ON b.id = i.branch_id
    LEFT JOIN families f ON f.id = i.family_id
    WHERE e.id IN (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})`);
  const out: Record<string, Record<string, string>> = {};
  for (const r of res.rows as Array<Record<string, unknown>>) {
    const o: Record<string, string> = {};
    fields.forEach((k, n) => {
      const v = r[`c${n}`];
      if (v != null && String(v).trim()) o[k] = String(v);
    });
    out[String(r.id)] = o;
  }
  return out;
}
