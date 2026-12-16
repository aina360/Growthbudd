import { and, eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { loadTenantLicense } from "@/lib/auth/license";
import { TASK_OWNER_FLAG } from "@/lib/tasks/owner";

type Tx = { select: (...a: any[]) => any };

/**
 * The owner a task may be given: the person entering it, or — with the firm's
 * `taskOwnerPicker` switch on — any ACTIVE team member of this firm. Throws a
 * 400 / 403 otherwise.
 */
export async function resolveTaskOwner(
  tx: Tx,
  session: { tenantId: string; userId: string },
  ownerId: string | undefined | null,
): Promise<string> {
  if (!ownerId || ownerId === session.userId) return session.userId;
  if ((await loadTenantLicense(session.tenantId)).featureFlags?.[TASK_OWNER_FLAG] !== true) {
    throw Object.assign(new Error("Choosing a task owner is not switched on for this firm."), { status: 403 });
  }
  const [u] = await tx
    .select({ id: users.id, status: users.status })
    .from(users)
    .where(and(eq(users.id, ownerId), eq(users.tenantId, session.tenantId)))
    .limit(1);
  if (!u || u.status !== "active") throw Object.assign(new Error("The task owner must be an active team member."), { status: 400 });
  return ownerId;
}
