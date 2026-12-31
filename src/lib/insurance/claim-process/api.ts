/** What every claim-process route checks first: the firm's switch, the permission, a real id. */

import { assertActiveLicense } from "@/lib/auth/license";
import { can, require as requireCap } from "@/lib/auth/rbac";
import { requireSession, type SessionUser } from "@/lib/auth/session";
import { ClaimError } from "./core";
import { claimProcessEnabled } from "./service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const scopeOf = (s: SessionUser) => ({ userId: s.userId, branchId: s.branchId ?? undefined, roles: s.roles });

export async function openSettings(change = false) {
  const session = await requireSession();
  if (!(await claimProcessEnabled(session))) throw new ClaimError("Not found", 404);
  requireCap(session.roles, change ? "insurance.claims.write" : "insurance.claims.view", session.permissions);
  if (change) await assertActiveLicense(session.tenantId, session.roles);
  return { session, scope: scopeOf(session), canWrite: can(session.roles, "insurance.claims.write", session.permissions), isOwner: session.roles.includes("owner") };
}

export async function openClaimProcess(params: Promise<{ id: string }>, change = false) {
  const at = await openSettings(change), { id } = await params;
  if (!UUID.test(id)) throw new ClaimError("Not found", 404);
  return { ...at, id };
}
export const idOr404 = (id: string) => { if (!UUID.test(id)) throw new ClaimError("Not found", 404); return id; };
