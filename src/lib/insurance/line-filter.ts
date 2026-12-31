/**
 * Personal Lines / Commercial Lines on the insurance lists: the ?line= filter
 * of the policy register, Renewals and Claims, and its counted chips. What a
 * line is comes from book.ts (PRODUCT_GROUPS) and nowhere else.
 *
 * The chips show for a firm whose insurance team has its own desk
 * (lib/auth/insurance-desk.ts): that office works by line.
 */

import { sql, type SQL } from "drizzle-orm";
import { inList, LINE_LABEL, lineSql, typesOfLine, type Line } from "./book";

const LINES: readonly Line[] = ["personal", "commercial"];

export const parseLine = (v: string | null | undefined): Line | null => (v === "personal" || v === "commercial" ? v : null);

/** The line a policy type belongs to; null for a type the book does not know. */
export const lineOfType = (type: string | null | undefined): Line | null => LINES.find((l) => typesOfLine(l).includes(type ?? "")) ?? null;

/** A policy of that line, by its policy_type column. No line chosen is both. */
export const policyLineSql = (policyType: SQL, line: Line | null): SQL => (line ? sql`${policyType} IN (${inList(typesOfLine(line))})` : sql`TRUE`);

/**
 * A claim's line: that of the policy it is linked to, else the one it was
 * recorded under (details.line, from the old CRM), else null. `alias` is the
 * claims table's name in the query — a literal from the caller, never input.
 */
export const claimLineKeySql = (alias: "c" | "insurance_claims", tenantId: string): SQL =>
  sql`COALESCE((SELECT ${lineSql("line_p")} FROM insurance_policies line_p WHERE line_p.id = ${sql.raw(alias)}.policy_id AND line_p.tenant_id = ${tenantId}::uuid), ${sql.raw(alias)}.details->>'line')`;
export const claimLineSql = (alias: "c" | "insurance_claims", tenantId: string, line: Line | null): SQL => (line ? sql`${claimLineKeySql(alias, tenantId)} = ${line}` : sql`TRUE`);

/** All lines · Personal Lines · Commercial Lines, from a count per line. */
export function lineChips(byLine: Array<{ line: string | null; c: number }>): Array<{ value: string; label: string; count: number; tone: "slate" | "sky" | "amber" }> {
  const count = (line: Line | null) => byLine.reduce((a, r) => (!line || r.line === line ? a + Number(r.c) : a), 0);
  return [
    { value: "", label: "All lines", count: count(null), tone: "slate" },
    { value: "personal", label: LINE_LABEL.personal, count: count("personal"), tone: "sky" },
    { value: "commercial", label: LINE_LABEL.commercial, count: count("commercial"), tone: "amber" },
  ];
}
