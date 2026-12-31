/**
 * How many records a saved filter matches right now. The conditions are the
 * list's Export conditions (lib/export/modules), which apply the viewer's access
 * and the list page's own filters, so the number is the list's. Where the two
 * are known to differ — a list with no export, a dashboard drill-down the export
 * does not read, a person whose export is narrower than their list — there is no
 * number: none is better than a wrong one.
 */

import { sql, type SQL } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { can, type Capability } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { EXPORT_MODULES } from "@/lib/export/registry";
import { exportModuleEnabled } from "@/lib/export/run";
import { dataWallApplies } from "@/lib/investors/access";

/** Past these a count is left out rather than holding the panel or the database up. */
const MAX_MS = 4_000;
const TOTAL_MS = 12_000;

type Source = {
  module: string;
  /** The record the list counts: an export may have a row per line. */
  id: string;
  params?: Record<string, string>;
  /** Params the list reads and its export does not ("cf_*" = any starting cf_). */
  skip?: string[];
  /** False for a person whose export holds less than their list. */
  countable?: (tx: Tx, session: SessionUser) => boolean | Promise<boolean>;
};

const has = (s: SessionUser, ...caps: Capability[]) => caps.some((c) => can(s.roles, c, s.permissions));

/** The dashboard's client filters, where a list takes them and its export does not. */
const CLIENT_DRILL = ["segment", "category", "fam", "tag", "src", "cf_*"];
const POLICY_DRILL = ["investor", "prod", "keep", "crm", "cbranch", "cseg", "ccat", "fam", "tag", "src", "cf_*", "ctype", "lsrc", "ind", "loss", "due"];
const POLICIES: Omit<Source, "params"> = { module: "insurance", id: "p.id", skip: POLICY_DRILL };

export const COUNT_SOURCES: Record<string, Source> = {
  "/dashboard/activities": { module: "activities", id: "a.id" },
  "/dashboard/agencies": { module: "agencies", id: "insurance_agencies.id" },
  "/dashboard/business-entries": { module: "business-entries", id: "be.id", skip: ["booked"] },
  "/dashboard/campaigns": { module: "campaigns", id: "c.id" },
  "/dashboard/couriers": { module: "couriers", id: "courier_entries.id" },
  "/dashboard/discovery": { module: "discovery", id: "fd.id" },
  "/dashboard/documents": { module: "documents", id: "compliance_documents.id" },
  "/dashboard/employees": { module: "team-members", id: "u.id" },
  "/dashboard/expected-inflows": { module: "expected-inflows", id: "ei.id" },
  "/dashboard/families": { module: "families", id: "f.id" },
  "/dashboard/financial-plans": { module: "financial-plans", id: "fp.id" },
  "/dashboard/fixed-deposits": { module: "fixed-deposits", id: "f.id" },
  "/dashboard/goals": { module: "goals", id: "g.id" },
  "/dashboard/insurance": POLICIES,
  "/dashboard/insurance/life": { ...POLICIES, params: { segment: "life" } },
  "/dashboard/insurance/general": { ...POLICIES, params: { segment: "general" } },
  "/dashboard/insurance/renewals": { module: "insurance-renewals", id: "p.id" },
  "/dashboard/insurance/commission": { module: "insurance-commissions", id: "c.id" },
  "/dashboard/insurance-claims": { module: "insurance-claims", id: "c.id", skip: ["queue", "logged_from", "logged_to", "closed_from", "closed_to", "who", "investor"] },
  "/dashboard/investors": { module: "clients", id: "investors.id" },
  "/dashboard/leads": { module: "leads", id: "leads.id" },
  "/dashboard/legal-registrations": { module: "legal-registrations", id: "lr.id" },
  "/dashboard/leave-applications": { module: "leave", id: "la.id" },
  "/dashboard/product-offerings": { module: "product-offerings", id: "po.id" },
  "/dashboard/proposals": {
    module: "proposals", id: "p.id", skip: ["preparer", "pbranch"],
    countable: (_tx, s) => has(s, "investor.view.all", "compliance.view"),
  },
  "/dashboard/review-meetings": {
    module: "meetings", id: "m.id",
    countable: async (tx, s) => has(s, "review_meeting.manage.all") || (await dataWallApplies(tx, s)),
  },
  "/dashboard/risk-profiles": { module: "risk-profiles", id: "i.id", skip: CLIENT_DRILL },
  "/dashboard/schemes": { module: "schemes", id: "s.id" },
  "/dashboard/service-requests": {
    module: "service-requests", id: "sr.id", skip: CLIENT_DRILL,
    countable: (_tx, s) => has(s, "service_request.view.all", "service_request.manage"),
  },
  "/dashboard/sip-rejections": { module: "sip-rejections", id: "r.id", skip: CLIENT_DRILL },
  "/dashboard/sips": { module: "sips", id: "sips.id", skip: ["cf_*"] },
  "/dashboard/tasks": { module: "tasks", id: "tasks.id", skip: ["investor"] },
  "/dashboard/templates": { module: "templates", id: "t.id" },
  "/dashboard/transactions": { module: "transactions", id: "transactions.id" },
  "/dashboard/visitors": { module: "visitors", id: "visitor_entries.id" },
};

/** Does this query string use something the export would not read? */
export function beyondExport(skip: string[] | undefined, search: string): boolean {
  if (!skip?.length) return false;
  return [...new URLSearchParams(search).keys()].some((key) =>
    skip.some((s) => (s.endsWith("*") ? key.startsWith(s.slice(0, -1)) : key === s)),
  );
}

/** Counts for each of these query strings, one after another; null where one cannot be told. */
export async function countSaved(session: SessionUser, listKey: string, searches: string[]): Promise<Array<number | null>> {
  const none = searches.map(() => null);
  const source = COUNT_SOURCES[listKey];
  const mod = source && EXPORT_MODULES[source.module];
  if (!mod || !mod.canView(session) || !(await exportModuleEnabled(session, mod))) return none;

  const out: Array<number | null> = [];
  const stopAt = Date.now() + TOTAL_MS;
  for (const search of searches) {
    if (Date.now() > stopAt || beyondExport(source.skip, search)) {
      out.push(null);
      continue;
    }
    const params = new URLSearchParams(search);
    for (const [k, v] of Object.entries(source.params ?? {})) params.set(k, v);
    try {
      // Its own transaction each: one that times out spoils only its own number.
      out.push(await withTenant(session.tenantId, async (tx) => {
        await tx.execute(sql`SELECT set_config('statement_timeout', ${String(MAX_MS)}, true)`);
        if (source.countable && !(await source.countable(tx, session))) return null;
        const conds: SQL[] = await mod.where(tx, session, params);
        const r = await tx.execute(sql`
          SELECT count(DISTINCT ${sql.raw(source.id)})::int AS n
            FROM ${mod.from}
           WHERE ${conds.length ? sql.join(conds, sql` AND `) : sql`TRUE`}
        `);
        return Number((r.rows[0] as { n?: unknown } | undefined)?.n ?? 0);
      }, { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles }));
    } catch (err) {
      console.error("[saved-filters] count failed", listKey, (err as Error).message);
      out.push(null);
    }
  }
  return out;
}
