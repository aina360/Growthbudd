/**
 * A team member's own insurance line: Personal Lines, Commercial Lines, or both
 * (users.insurance_line, set on the team member's page). Someone on one line
 * sees and adds only that line's policies, claims, leads, quotes and
 * commissions, their own included. The client page is the exception: it shows
 * everything the client holds.
 *
 * `session.insuranceLine` is filled for the request by getSession, and only for
 * a firm with the switch on, so every rule here is off elsewhere. A record
 * whose line is not known stays visible to everyone.
 */

import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/jwt";
import { inList, LINE_LABEL, typesOfLine, type Line } from "./book";
import { LEAD_PRODUCT_GROUPS, lineOfLeadProduct } from "./leads/core";
import { claimLineKeySql, lineOfType } from "./line-filter";

export const TEAM_LINES_FLAG = "insuranceTeamLines";

type Who = Pick<SessionUser, "insuranceLine">;
type Self = Pick<SessionUser, "userId" | "insuranceOwnBook">;

/**
 * Someone who sees only their own insurance work (session.insuranceOwnBook):
 * what they sold, handle or own, and everything of a client they are the RM of.
 */
export const isTheirsSql = {
  policy: (me: string, alias: string): SQL => sql`(${sql.raw(alias)}.sold_by_user_id = ${me}::uuid OR ${rmOfClient(me, alias)})`,
  claim: (me: string, alias: string): SQL => sql`(${sql.raw(alias)}.rm_id = ${me}::uuid OR ${rmOfClient(me, alias)}
    OR EXISTS (SELECT 1 FROM insurance_policies own_p WHERE own_p.id = ${sql.raw(alias)}.policy_id AND own_p.sold_by_user_id = ${me}::uuid))`,
  opportunity: (me: string, alias: string): SQL => sql`(${sql.raw(alias)}.owner_id = ${me}::uuid OR ${rmOfClient(me, alias)})`,
};
const rmOfClient = (me: string, alias: string) =>
  sql`EXISTS (SELECT 1 FROM investors own_i WHERE own_i.id = ${sql.raw(alias)}.investor_id AND own_i.rm_id = ${me}::uuid)`;

/** The own-book half of a scope; TRUE for a head and at every other firm. */
export const ownBookSql = (s: Self, kind: keyof typeof isTheirsSql, alias: string): SQL =>
  s.insuranceOwnBook ? isTheirsSql[kind](s.userId, alias) : sql`TRUE`;

/** The one line this person works on; null is both. */
export const staffLine = (s: Who): Line | null => s.insuranceLine ?? null;
const other = (line: Line): Line => (line === "personal" ? "commercial" : "personal");

/** May this person work on a record of that line? */
export const worksOnLine = (s: Who, line: Line | null): boolean => !staffLine(s) || !line || line === staffLine(s);
export const worksOnType = (s: Who, policyType: string | null | undefined): boolean => worksOnLine(s, lineOfType(policyType));

/** A policy on this person's line, by its policy_type column. */
export function ownTypeSql(s: Who, policyType: SQL): SQL {
  const line = staffLine(s);
  return line ? sql`COALESCE(${policyType}, '') NOT IN (${inList(typesOfLine(other(line)))})` : sql`TRUE`;
}

/** A claim on this person's line. `alias` is the claims table's name in the query. */
export function ownClaimSql(s: Who, alias: string, tenantId: string): SQL {
  const line = staffLine(s);
  return line ? sql`${claimLineKeySql(alias, tenantId)} IS DISTINCT FROM ${other(line)}` : sql`TRUE`;
}

/** A lead on this person's line: one that asks for an insurance product of the other line is not. */
export function ownLeadSql(s: Who, alias: string): SQL {
  const line = staffLine(s);
  const theirs = LEAD_PRODUCT_GROUPS.find((g) => g.line !== line)?.products ?? [];
  return line ? sql`COALESCE(${sql.raw(alias)}.insurance_product, '') NOT IN (${inList(theirs)})` : sql`TRUE`;
}

/** An opportunity's line: its request's policy type. Before quotes are asked for, only a life one is known to be Personal Lines: health may be a group policy, general either. */
export const opportunityLine = (product: string, policyType: string | null | undefined): Line | null =>
  lineOfType(policyType) ?? (product === "life_insurance" ? "personal" : null);

/** The same rule in a query. `alias` is the opportunities table's name. */
export function ownOpportunitySql(s: Who & Partial<Self>, alias: string): SQL {
  const onLine = opportunityLineSql(s, alias);
  return s.insuranceOwnBook && s.userId ? sql`(${onLine} AND ${isTheirsSql.opportunity(s.userId, alias)})` : onLine;
}

function opportunityLineSql(s: Who, alias: string): SQL {
  const line = staffLine(s);
  if (!line) return sql`TRUE`;
  const o = sql.raw(alias);
  const asked = sql`(SELECT line_r.policy_type FROM insurance_rfqs line_r WHERE line_r.opportunity_id = ${o}.id AND line_r.tenant_id = ${o}.tenant_id LIMIT 1)`;
  const byProduct = line === "commercial" ? sql`${o}.product <> 'life_insurance'` : sql`TRUE`;
  return sql`CASE WHEN ${asked} IS NOT NULL THEN ${asked} NOT IN (${inList(typesOfLine(other(line)))}) ELSE ${byProduct} END`;
}

/** What to say when someone on one line saves the other line's business; null when they may. */
export const lineProblem = (s: Who, line: Line | null): string | null =>
  worksOnLine(s, line) ? null : `This is ${LINE_LABEL[line!]} business. You work on ${LINE_LABEL[staffLine(s)!]}.`;

const refuse = (problem: string | null) => {
  if (problem) throw Object.assign(new Error(problem), { status: 403 });
};
export const assertOwnType = (s: Who, policyType: string | null | undefined): void => refuse(lineProblem(s, lineOfType(policyType)));
export const assertOwnLeadProduct = (s: Who, product: string | null | undefined): void => refuse(lineProblem(s, lineOfLeadProduct(product)));

/** Of these records, the ones on this person's line and in their own book: what the client page may link to. */
export async function ownIds(tx: Tx, s: SessionUser, kind: "policy" | "claim" | "opportunity", ids: string[]): Promise<Set<string>> {
  if ((!staffLine(s) && !s.insuranceOwnBook) || !ids.length) return new Set(ids);
  const from = { policy: sql`insurance_policies r`, claim: sql`insurance_claims r`, opportunity: sql`client_opportunities r` }[kind];
  const own = { policy: ownTypeSql(s, sql`r.policy_type`), claim: ownClaimSql(s, "r", s.tenantId), opportunity: ownOpportunitySql(s, "r") }[kind];
  const rows = (await tx.execute(sql`SELECT r.id::text AS id FROM ${from}
    WHERE r.tenant_id = ${s.tenantId}::uuid AND r.id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}) AND ${own} AND ${ownBookSql(s, kind, "r")}`)).rows as Array<{ id: string }>;
  return new Set(rows.map((r) => r.id));
}
