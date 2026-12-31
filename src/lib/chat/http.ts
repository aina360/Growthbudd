/** What the Team Chat routes share. Each route checks "chat.use" itself, then calls chatCaller. */

import { withTenant } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { assertActiveLicense } from "@/lib/auth/license";
import { isUuid } from "@/lib/couriers/entry";

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];

export async function chatCaller(session: SessionUser, opts?: { write?: boolean }) {
  if (opts?.write) await assertActiveLicense(session.tenantId, session.roles);
  const me = { tenantId: session.tenantId, userId: session.userId };
  return {
    me,
    run: <T>(fn: (tx: Tx) => Promise<T>) => withTenant(session.tenantId, fn, { userId: session.userId, branchId: session.branchId, roles: session.roles }),
  };
}

/** A path id, or a 404 rather than a database error. */
export function idOr404(v: string): string {
  if (!isUuid(v)) throw Object.assign(new Error("Not found."), { status: 404 });
  return v;
}

export const badRequest = (message: string) => Object.assign(new Error(message), { status: 400 });
