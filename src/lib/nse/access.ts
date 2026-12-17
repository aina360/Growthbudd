/**
 * Who may do what with NSE on a client.
 *
 *   see    — anyone who can see the client sees its NSE UCC, mandates, orders.
 *   act    — place / cancel orders, register mandates, link the UCC: the
 *            `nse.transact` capability AND the right to edit this client
 *            (investor.edit.all, or investor.edit.assigned on one's own client;
 *            a branch-scoped head: their branch) — the same rule as the KYC check.
 */

import type { SessionUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import type { Tx } from "@/db/client";
import { loadViewableInvestor } from "@/lib/investors/access";

export function mayTransactOnNse(session: SessionUser): boolean {
  return can(session.roles, "nse.transact", session.permissions);
}

export function mayEditClient(session: SessionUser, client: { rmId: string | null; branchId: string | null }): boolean {
  if (can(session.roles, "investor.edit.all", session.permissions)) return true;
  if (!can(session.roles, "investor.edit.assigned", session.permissions)) return false;
  const branchScoped = !session.roles.includes("owner") && session.roles.includes("branch_head") && !!session.branchId;
  return branchScoped ? client.branchId === session.branchId : client.rmId === session.userId;
}

export type NseClientAccess =
  | { ok: true; client: NonNullable<Awaited<ReturnType<typeof loadViewableInvestor>>>; canAct: boolean }
  | { ok: false; status: number; error: string };

export async function loadNseClient(tx: Tx, session: SessionUser, clientId: string, need: "see" | "act"): Promise<NseClientAccess> {
  const client = await loadViewableInvestor(tx, session, clientId);
  if (!client) return { ok: false, status: 404, error: "Client not found" };
  const canAct = mayTransactOnNse(session) && mayEditClient(session, client);
  if (need === "act" && !canAct) return { ok: false, status: 403, error: "You can place NSE orders only on clients you can edit." };
  return { ok: true, client, canAct };
}
