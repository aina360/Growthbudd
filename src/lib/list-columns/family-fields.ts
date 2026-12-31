/**
 * The Families list's columns: the ones the table has always drawn, and the
 * fields of the family's profile a person can ADD from "Manage columns".
 *
 * Each field is an expression over `f` (families), `b` (branch), `u` (the
 * family's RM) and `h` (the head's client record) — static text, never user
 * input. `h` and the member fields are cut to the viewer's own book, so a head
 * or member they may not open reads as blank. A key a cookie names that is not
 * offered is dropped.
 */
import { sql, type SQL } from "drizzle-orm";
import { aliveClient } from "@/lib/metrics/scope";
import type { ExtraFieldDef } from "./types";

type Def = ExtraFieldDef & {
  expr: string;
  /** Licence field keys: offered when ANY of them is allowed. */
  gate?: string[];
  /** Reads a client record, so only for someone who may see clients. */
  clients?: boolean;
  /** Offered only with this firm switch on. */
  flag?: "residency";
};

const TS = (e: string) => `to_char(${e} AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY')`;
const D = (e: string) => `to_char(${e}, 'DD Mon YYYY')`;
const WORDS = (e: string) => `initcap(replace(${e}, '_', ' '))`;
/** The household's own address where one is typed, else the head's — members take it. */
const PLACE = (part: string) => `COALESCE(NULLIF(f.address->>'${part}', ''), NULLIF(h.address->>'${part}', ''))`;

const ADDRESS = ["address", "city", "state", "pincode"];

export const FAMILY_EXTRA_FIELDS: Def[] = [
  // Family
  { key: "code", label: "Family code", group: "Family", expr: "f.family_code" },
  { key: "category", label: "Category", group: "Family", expr: "f.family_category" },
  {
    key: "residency",
    label: "Residential status",
    group: "Family",
    flag: "residency",
    expr: "CASE f.residency_status WHEN 'indian_resident' THEN 'Indian resident' WHEN 'nri' THEN 'NRI' WHEN 'oci' THEN 'OCI' WHEN 'pio' THEN 'PIO' WHEN 'foreign_national' THEN 'Foreign national' END",
  },
  { key: "branch", label: "Branch", group: "Family", expr: "b.name" },
  { key: "tags", label: "Tags", group: "Family", expr: "NULLIF(array_to_string(ARRAY(SELECT jsonb_array_elements_text(COALESCE(f.tags, '[]'::jsonb))), ', '), '')" },
  { key: "notes", label: "Notes", group: "Family", expr: "left(f.notes, 200)" },
  // Reviews
  { key: "review_freq", label: "Review frequency", group: "Reviews", expr: WORDS("f.review_frequency") },
  { key: "first_meeting", label: "First meeting", group: "Reviews", expr: D("f.first_meeting_date") },
  { key: "last_review", label: "Last review", group: "Reviews", expr: TS("f.last_review_at") },
  { key: "health_score", label: "Health score", group: "Reviews", expr: "f.health_score::text" },
  // Address
  { key: "address", label: "Address", group: "Address", clients: true, gate: ADDRESS, expr: `NULLIF(concat_ws(', ', ${PLACE("line1")}, ${PLACE("city")}, ${PLACE("state")}, ${PLACE("pincode")}), '')` },
  { key: "city", label: "City", group: "Address", clients: true, gate: ["city"], expr: PLACE("city") },
  { key: "state", label: "State", group: "Address", clients: true, gate: ["state"], expr: PLACE("state") },
  { key: "pincode", label: "Pincode", group: "Address", clients: true, gate: ["pincode"], expr: PLACE("pincode") },
  { key: "country", label: "Country", group: "Address", clients: true, gate: ADDRESS, expr: PLACE("country") },
  // Head of family
  { key: "head_mobile", label: "Head's mobile", group: "Head of family", clients: true, gate: ["phone"], expr: "h.phone" },
  { key: "head_email", label: "Head's email", group: "Head of family", clients: true, gate: ["email"], expr: "h.email" },
  {
    key: "head_pan",
    label: "Head's PAN",
    group: "Head of family",
    clients: true,
    gate: ["pan"],
    expr: "CASE WHEN upper(h.pan) ~ '^[A-Z]{5}[0-9]{4}[A-Z]$' THEN substr(upper(h.pan), 1, 3) || '••••' || right(upper(h.pan), 2) END",
  },
  { key: "head_dob", label: "Head's date of birth", group: "Head of family", clients: true, gate: ["dob"], expr: D("h.dob") },
  // Members — `members_of` is replaced with the live members this viewer may see.
  { key: "member_names", label: "Member names", group: "Members", clients: true, expr: "(SELECT string_agg(m.name, ', ' ORDER BY m.name) FROM members_of)" },
  { key: "minors", label: "Minors", group: "Members", clients: true, expr: "(SELECT count(*) FILTER (WHERE m.is_minor)::text FROM members_of)" },
  // Relationship
  { key: "rm_email", label: "RM email", group: "Relationship manager", expr: "u.email" },
  { key: "rm_phone", label: "RM mobile", group: "Relationship manager", expr: "u.phone" },
  // Record
  { key: "created", label: "Added on", group: "Record", expr: TS("f.created_at") },
  { key: "updated", label: "Last updated", group: "Record", expr: TS("f.updated_at") },
];

const BY_KEY = new Map(FAMILY_EXTRA_FIELDS.map((f) => [f.key, f]));

/** Fields offered to this viewer. */
export function familyExtraOptions({
  allowed,
  clientView,
  residency,
}: {
  allowed: (field: string) => boolean;
  clientView: boolean;
  residency: boolean;
}): ExtraFieldDef[] {
  return FAMILY_EXTRA_FIELDS.filter(
    (f) => (!f.gate || f.gate.some(allowed)) && (!f.clients || clientView) && (f.flag !== "residency" || residency),
  ).map(({ key, label, group }) => ({ key, label, group }));
}

/** Values of the chosen fields for these families: `{ [familyId]: { [fieldKey]: text } }`. */
export async function loadFamilyExtra(
  tx: { execute: (q: any) => Promise<{ rows: any[] }> },
  ids: string[],
  keys: string[],
  allowed: Set<string>,
  /** The viewer's client scope on the aliases `h` and `m`; FALSE for no client access. */
  scope: { head: SQL; members: SQL },
): Promise<Record<string, Record<string, string>>> {
  const fields = keys.filter((k) => allowed.has(k) && BY_KEY.has(k));
  if (!ids.length || !fields.length) return {};
  const membersOf = sql`investors m WHERE m.tenant_id = f.tenant_id AND m.family_id = f.id AND ${aliveClient("m")} AND ${scope.members}`;
  const cols = fields.map((k, n) => {
    const [before, after] = BY_KEY.get(k)!.expr.split("members_of");
    const expr = after === undefined ? sql.raw(before) : sql`${sql.raw(before)}${membersOf}${sql.raw(after)}`;
    return sql`(${expr}) AS ${sql.raw(`"c${n}"`)}`;
  });
  const res = await tx.execute(sql`
    SELECT f.id, ${sql.join(cols, sql`, `)}
    FROM families f
    LEFT JOIN branches b ON b.id = f.branch_id
    LEFT JOIN users u ON u.id = f.rm_id
    LEFT JOIN LATERAL (
      SELECT h.phone, h.email, h.pan, h.dob, h.address FROM investors h
       WHERE h.id = f.primary_investor_id AND h.deleted_at IS NULL AND ${scope.head}
      OFFSET 0
    ) h ON true
    WHERE f.id IN (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})
  `);
  const out: Record<string, Record<string, string>> = {};
  for (const r of res.rows as Array<Record<string, unknown>>) {
    const o: Record<string, string> = {};
    fields.forEach((k, n) => {
      const v = r[`c${n}`];
      if (v == null || String(v).trim() === "") return;
      o[k] = String(v);
    });
    out[String(r.id)] = o;
  }
  return out;
}
