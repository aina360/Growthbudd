/**
 * Who may use Data clean-up, and over which records. SERVER-ONLY.
 *
 * The page changes many records at once, so it is for the people who already
 * run Merge Clients: `dashboard.view.owner` (the owner, or anyone granted it).
 * Even then every scan, fix and merge stays inside the viewer's own access —
 * clients through investorScopeSql, leads through leadScopeSql — so a grant
 * never widens what they can touch.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { can, require as requireCap } from "@/lib/auth/rbac";
import { investorScopeSql } from "@/lib/investors/access";
import { leadScopeSql } from "@/lib/leads/access";
import type { ScanScope } from "./scan";

export function canUseCleanup(session: SessionUser): boolean {
  return can(session.roles, "dashboard.view.owner", session.permissions);
}

export function requireCleanup(session: SessionUser): void {
  requireCap(session.roles, "dashboard.view.owner", session.permissions);
}

const forbidden = (e: any) => e?.status === 403;

/** The viewer's clients (alias i) and leads (alias l); null where they may see none. */
export async function cleanupScope(tx: Tx, session: SessionUser): Promise<ScanScope> {
  const investors = await investorScopeSql(tx, session, "i").catch((e: any) => {
    if (forbidden(e)) return null;
    throw e;
  });
  let leads: ReturnType<typeof leadScopeSql> | null = null;
  try {
    leads = leadScopeSql(session, "l");
  } catch (e: any) {
    if (!forbidden(e)) throw e;
  }
  return {
    investors: investors ? sql`i.tenant_id = ${session.tenantId}::uuid AND (${investors})` : null,
    leads: leads ? sql`l.tenant_id = ${session.tenantId}::uuid AND (${leads})` : null,
  };
}
