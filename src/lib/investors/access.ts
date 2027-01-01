/**
 * Client (investor) row-level access scope.
 *
 * RLS isolates by TENANT only — it does NOT slice a tenant's clients by who may
 * see them. That slice is the application's job, and it has to be applied in
 * EVERY query that returns a list of clients: the list page, the Excel export,
 * and the JSON API (which is also what the mobile app reads).
 *
 * Whether the slice applies at all is a PER-TENANT switch —
 * `tenants.restrict_user_data_scope`, default FALSE. Some firms run a shared
 * book where every RM serves every client; others need a hard wall between
 * books. Default-off means no existing firm's visibility changes until its
 * owner (or platform admin) deliberately turns the wall on.
 *
 * When the switch is ON (mirrors the capability matrix in lib/auth/rbac.ts):
 *   owner / compliance / back_office / ops  → the whole firm's book
 *   branch_head (with a branch)             → their branch only
 *   rm                                      → clients assigned to them
 *
 * When it is OFF every role that may view clients at all sees the whole book.
 * The capability gate is NOT part of the switch: a role with no client
 * capability (marketing …) is blocked either way, as the API has always done.
 *
 * Deliberately mirrors `lib/leads/access.ts`, which does the same job for the
 * pipeline. NOTE: lead scoping is unconditional and predates this switch —
 * turning this off does not widen lead visibility.
 */

import { and, eq, isNull, sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { investors } from "@/db/schema";
import type { SessionUser } from "@/lib/auth/session";
import type { MetricScope } from "@/lib/metrics/scope";
import { can, requireAny, SHARED_BOOK_MARKER } from "@/lib/auth/rbac";
// Session-level helper — its canonical home is the leads access module (its
// first caller). Branch scoping is identical for clients and leads.
import { hasExplicitGrant, isClientBranchScoped } from "@/lib/leads/access";
import { loadTenantLicense } from "@/lib/auth/license";

/**
 * Desk heads (We Care, 2026-11-21): with the firm's "deskHeadAccess" switch on,
 * someone people report to (users.reporting_manager_id, any depth) sees their
 * own clients AND their reports' clients wherever the "own book" rule applies.
 * Off — every other firm — the own book is exactly the viewer's own clients.
 */
export const DESK_HEAD_FLAG = "deskHeadAccess";

/** The viewer plus everyone who reports to them (any depth), when the firm has desk heads; else just the viewer. */
export async function ownBookRmIds(tx: any, session: SessionUser): Promise<string[]> {
  const lic = await loadTenantLicense(session.tenantId, session.roles);
  if (lic.featureFlags?.[DESK_HEAD_FLAG] !== true) return [session.userId];
  const r = await tx.execute(sql`
    WITH RECURSIVE team AS (
      SELECT id FROM users WHERE tenant_id = ${session.tenantId}::uuid AND reporting_manager_id = ${session.userId}::uuid
      UNION
      SELECT u.id FROM users u JOIN team t ON u.reporting_manager_id = t.id WHERE u.tenant_id = ${session.tenantId}::uuid
    )
    SELECT id FROM team
  `);
  const ids = (r.rows as Array<{ id: string }>).map((x) => x.id).filter((id) => id !== session.userId);
  return [session.userId, ...ids];
}

/**
 * One shared client book (Investment Options, 2026-11-25): with the firm's
 * "sharedClientBook" switch on, the mobile app no longer narrows an RM to
 * their own clients and a branch head to their branch — they see the whole
 * book there too, as they do on the web with the data wall off.
 */
export const SHARED_CLIENT_BOOK_FLAG = "sharedClientBook";

/** Does the mobile app's own-book / own-branch rule narrow this viewer? */
export async function mobileOwnBookApplies(session: SessionUser): Promise<boolean> {
  if (!session.mobile || session.roles.some((r) => ["owner", "ops", "back_office"].includes(r))) return false;
  // "clientBookEverywhere" (the marker) and a ticked "View all clients" open
  // the app's book too — the firm's rule of 2026-12-16: what the CRM grants
  // reaches the app.
  if (session.roles.includes(SHARED_BOOK_MARKER)) return false;
  if (hasExplicitGrant(session, "investor.view.all")) return false;
  const lic = await loadTenantLicense(session.tenantId, session.roles);
  return lic.featureFlags?.[SHARED_CLIENT_BOOK_FLAG] !== true && lic.featureFlags?.["clientBookEverywhere"] !== true;
}

/** `<alias>.rm_id` is in the viewer's own book (see ownBookRmIds). */
async function ownBookSql(tx: any, session: SessionUser, alias: string) {
  const ids = await ownBookRmIds(tx, session);
  if (ids.length === 1) return sql`${sql.raw(`${alias}.rm_id`)} = ${session.userId}::uuid`;
  return sql`${sql.raw(`${alias}.rm_id`)} IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`;
}

/** Throws 403 when the caller has no client visibility at all. */
/**
 * `investors <alias>` is a client of the insurance desk: their RM is on the
 * insurance team, or they hold a policy, a claim or an insurance opportunity.
 */
export function insuranceClientSql(alias: string) {
  const id = sql.raw(`${alias}.id`), tenant = sql.raw(`${alias}.tenant_id`), rm = sql.raw(`${alias}.rm_id`);
  return sql`(
    ${rm} IN (SELECT desk_u.id FROM users desk_u WHERE desk_u.tenant_id = ${tenant} AND 'insurance_team' = ANY(desk_u.roles))
    OR EXISTS (SELECT 1 FROM insurance_policies desk_p WHERE desk_p.tenant_id = ${tenant} AND desk_p.investor_id = ${id})
    OR EXISTS (SELECT 1 FROM insurance_claims desk_c WHERE desk_c.tenant_id = ${tenant} AND desk_c.investor_id = ${id})
    OR EXISTS (SELECT 1 FROM client_opportunities desk_o WHERE desk_o.tenant_id = ${tenant} AND desk_o.investor_id = ${id} AND desk_o.pipeline = 'insurance')
  )`;
}

export function seesInsuranceClients(session: SessionUser): boolean {
  return can(session.roles, "investor.view.insurance", session.permissions);
}

/**
 * The insurance clients this person sees: the whole desk's, or only those they
 * have a policy, a claim or an opportunity with (session.insuranceOwnBook).
 */
function deskClientSql(session: SessionUser, alias: string) {
  if (!session.insuranceOwnBook) return insuranceClientSql(alias);
  const id = sql.raw(`${alias}.id`), tenant = sql.raw(`${alias}.tenant_id`), me = sql`${session.userId}::uuid`;
  return sql`(
    EXISTS (SELECT 1 FROM insurance_policies desk_p WHERE desk_p.tenant_id = ${tenant} AND desk_p.investor_id = ${id} AND desk_p.sold_by_user_id = ${me})
    OR EXISTS (SELECT 1 FROM insurance_claims desk_c WHERE desk_c.tenant_id = ${tenant} AND desk_c.investor_id = ${id} AND desk_c.rm_id = ${me})
    OR EXISTS (SELECT 1 FROM client_opportunities desk_o WHERE desk_o.tenant_id = ${tenant} AND desk_o.investor_id = ${id} AND desk_o.pipeline = 'insurance' AND desk_o.owner_id = ${me})
  )`;
}

/** An assigned-only viewer's clients: their own book, and the insurance desk's when they work for it. */
async function assignedSql(tx: any, session: SessionUser, alias: string) {
  const own = await ownBookSql(tx, session, alias);
  return seesInsuranceClients(session) ? sql`(${own} OR ${deskClientSql(session, alias)})` : own;
}

/**
 * May an assigned-only editor change this client as if it were their own? The
 * insurance team shares the clients its people look after; a client of an
 * investment RM who also holds a policy stays that RM's to edit.
 */
export async function isInsuranceTeamClient(tx: any, session: SessionUser, client: { id: string; rmId: string | null }): Promise<boolean> {
  if (!client.rmId || !seesInsuranceClients(session)) return false;
  const r = await tx.execute(sql`
    SELECT 1 FROM users u WHERE u.id = ${client.rmId}::uuid AND u.tenant_id = ${session.tenantId}::uuid AND 'insurance_team' = ANY(u.roles)
      AND EXISTS (SELECT 1 FROM investors desk_i WHERE desk_i.id = ${client.id}::uuid AND ${await assignedSql(tx, session, "desk_i")}) LIMIT 1
  `);
  return r.rows.length > 0;
}

export function requireInvestorView(session: SessionUser) {
  requireAny(
    session.roles,
    ["investor.view.all", "investor.view.assigned"],
    session.permissions
  );
}

export function canViewAllInvestors(session: SessionUser) {
  return can(session.roles, "investor.view.all", session.permissions);
}

/** The owner chose this person's permissions explicitly (an allow-list). */
export function hasCustomPermissions(session?: SessionUser): boolean {
  return !!session && !session.roles.includes("owner") && (session.permissions?.length ?? 0) > 0;
}

/**
 * Is the per-tenant data wall switched on? Read inside the CALLER's existing
 * transaction so it costs one cheap indexed read and needs no second pool
 * connection (every call site is already inside withTenant). Unreadable or
 * missing → false, i.e. fail OPEN to the long-standing firm-wide behaviour
 * rather than hiding a firm's own clients from it on a transient error.
 */
export async function isDataScopeRestricted(tx: any, tenantId: string, session?: SessionUser): Promise<boolean> {
  // An owner who ticked "Customize access permissions" for this person has
  // said exactly what they may see. Honour it whatever the firm switch says:
  // the switch is set from the AINA console, so with it off an owner who
  // unticked "View all clients" saw nothing change. Users who were never
  // customised keep the firm's shared-book default.
  if (hasCustomPermissions(session)) return true;
  try {
    const r = await tx.execute(sql`
      SELECT restrict_user_data_scope AS on FROM tenants WHERE id = ${tenantId}::uuid LIMIT 1
    `);
    return (r.rows[0] as { on?: boolean } | undefined)?.on !== false;
  } catch {
    return true;
  }
}

/**
 * Does the per-user data wall apply to this viewer at all? False for the owner
 * (never customised, sees everything) and for anyone at a firm with the switch
 * off who was not customised. Every narrowing the "every module honours own
 * clients" change added BEYOND the shared client scope — own-only rules,
 * prepared-by-me rules, own-bookings locks, page capability gates — applies
 * only when this is true; otherwise the screen keeps its earlier behaviour.
 */
export async function dataWallApplies(tx: any, session: SessionUser): Promise<boolean> {
  if (session.roles.includes("owner")) return false;
  return isDataScopeRestricted(tx, session.tenantId, session);
}

/** `dataWallApplies` for code outside a transaction (page gates). */
export async function dataWallAppliesFor(session: SessionUser): Promise<boolean> {
  if (session.roles.includes("owner")) return false;
  return withTenant(session.tenantId, (tx) => isDataScopeRestricted(tx, session.tenantId, session));
}

/**
 * Does the client scope actually NARROW this viewer's book? False when the
 * wall does not apply to them (`dataWallApplies`) and for a firm-wide client
 * viewer even with the wall on. Callers that wrap the client scope in an
 * `EXISTS (SELECT 1 FROM investors …)` skip the EXISTS when this is false, so
 * a record whose client is missing, deleted or purged never disappears for a
 * viewer who was never narrowed (the owner above all).
 */
export async function clientScopeNarrows(tx: any, session: SessionUser): Promise<boolean> {
  if (!(await dataWallApplies(tx, session))) return false;
  if (!can(session.roles, "investor.view.all", session.permissions) && !can(session.roles, "investor.view.assigned", session.permissions)) return true;
  if ((session.roles.includes("branch_head") || session.roles.includes("rm")) && (await mobileOwnBookApplies(session))) return true;
  if (isClientBranchScoped(session)) return true;
  return !canViewAllInvestors(session);
}

/**
 * Drizzle condition restricting a client query to what this session may see.
 * `undefined` means "no restriction" — either the tenant has the switch off or
 * the caller is a firm-wide viewer — so callers can drop it into an `and(...)`
 * without an extra branch.
 */
export async function investorScopeCondition(tx: any, session: SessionUser) {
  requireInvestorView(session);
  if (await mobileOwnBookApplies(session)) {
    if (session.roles.includes("branch_head")) return session.branchId ? eq(investors.branchId, session.branchId) : sql`FALSE`;
    if (session.roles.includes("rm")) return ownBookSql(tx, session, "investors");
  }
  if (!(await isDataScopeRestricted(tx, session.tenantId, session))) return undefined;
  if (isClientBranchScoped(session)) return eq(investors.branchId, session.branchId!);
  if (canViewAllInvestors(session)) return undefined;
  return assignedSql(tx, session, "investors");
}

/**
 * Same rule as raw SQL, for queries built with sql`` fragments rather than the
 * query builder. Returns `TRUE` when unrestricted so it can be joined into an
 * AND chain unconditionally.
 */
export async function investorScopeSql(tx: any, session: SessionUser, alias = "investors") {
  requireInvestorView(session);
  if (await mobileOwnBookApplies(session)) {
    if (session.roles.includes("branch_head")) return session.branchId ? sql`${sql.raw(`${alias}.branch_id`)} = ${session.branchId}::uuid` : sql`FALSE`;
    if (session.roles.includes("rm")) return ownBookSql(tx, session, alias);
  }
  if (!(await isDataScopeRestricted(tx, session.tenantId, session))) return sql`TRUE`;
  if (isClientBranchScoped(session)) {
    return sql`${sql.raw(`${alias}.branch_id`)} = ${session.branchId}::uuid`;
  }
  if (canViewAllInvestors(session)) return sql`TRUE`;
  return assignedSql(tx, session, alias);
}

/**
 * The clients on this person's list in the app, for the figures above it
 * (Home's AUM, clients and SIP), so a tile counts the rows it opens. Null =
 * they may not see clients at all.
 */
export async function mobileBookScope(tx: any, session: SessionUser): Promise<MetricScope | null> {
  if (!can(session.roles, "investor.view.all", session.permissions) && !can(session.roles, "investor.view.assigned", session.permissions)) return null;
  if ((await investorScopeCondition(tx, session)) === undefined) return { tenantId: session.tenantId };
  const mine = await investorScopeSql(tx, session, "book_i");
  return {
    tenantId: session.tenantId,
    clientSql: (alias) => sql`${sql.raw(alias)}.id IN (SELECT book_i.id FROM investors book_i WHERE book_i.tenant_id = ${session.tenantId}::uuid AND ${mine})`,
  };
}

/** Authorize the parent before returning any child records or private files. */
export async function loadViewableInvestor(tx: Tx, session: SessionUser, id: string) {
  const scope = await investorScopeCondition(tx, session);
  const [row] = await tx.select().from(investors).where(and(
    eq(investors.id, id), eq(investors.tenantId, session.tenantId), isNull(investors.deletedAt), scope,
  )).limit(1);
  return row ?? null;
}

export async function assertInvestorAccess(session: SessionUser, id: string): Promise<void> {
  const found = await withTenant(session.tenantId, tx => loadViewableInvestor(tx, session, id));
  if (!found) throw Object.assign(new Error("Investor not found"), { status: 404 });
}
