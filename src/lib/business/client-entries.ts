/**
 * A client's Business Entries for the client page's Portfolio (2026-12-15).
 * Same viewer rule as the Business Entries list: the roles that work the
 * module, and an RM without firm-wide view sees only their own bookings. The
 * caller has already checked the viewer may open this client (loadViewableInvestor).
 */

import { sql } from "drizzle-orm";
import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";

const MANAGE_ROLES = ["owner", "branch_head", "rm", "back_office", "ops"];
export const CLIENT_ENTRIES_LIMIT = 200;

export type ClientBusinessEntry = {
  id: string;
  productType: string;
  businessDate: string;
  status: string;
  totalAmount: string;
  platform: string | null;
  lines: { t: string; a: string | null; s: string | null; f: string | null }[] | null;
};

export const canSeeBusinessEntries = (session: SessionUser): boolean =>
  session.roles.some((r) => MANAGE_ROLES.includes(r));

export async function loadClientBusinessEntries(tx: any, session: SessionUser, investorId: string): Promise<ClientBusinessEntry[]> {
  if (!canSeeBusinessEntries(session)) return [];
  const seesAll = can(session.roles, "investor.view.all", session.permissions) || can(session.roles, "reports.business", session.permissions);
  const res = await tx.execute(sql`
    SELECT e.id, e.product_type AS "productType", e.business_date::text AS "businessDate", e.status,
           e.total_amount::text AS "totalAmount", e.platform,
           (SELECT json_agg(json_build_object('t', COALESCE(NULLIF(l.type_label, ''), l.txn_type), 'a', l.amount::text,
                                              's', l.scheme_name, 'f', l.from_scheme_name) ORDER BY l.sort_order)
              FROM business_entry_lines l WHERE l.entry_id = e.id) AS lines
      FROM business_entries e
     WHERE e.tenant_id = ${session.tenantId}::uuid AND e.investor_id = ${investorId}::uuid
       ${seesAll ? sql`` : sql`AND e.rm_id = ${session.userId}::uuid`}
     ORDER BY e.business_date DESC, e.created_at DESC
     LIMIT ${CLIENT_ENTRIES_LIMIT}`);
  return res.rows as ClientBusinessEntry[];
}
