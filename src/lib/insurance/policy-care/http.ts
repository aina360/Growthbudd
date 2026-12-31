/** One write to a policy the person may see and change. The route has checked the session and the permission. Server only. */

import { NextResponse } from "next/server";
import { withTenant, type Tx } from "@/db/client";
import { assertActiveLicense } from "@/lib/auth/license";
import type { SessionUser } from "@/lib/auth/session";
import { loadViewablePolicy } from "../register-access";
import { requirePolicyCare, type Who } from "./service";

export async function policyWrite<T>(session: SessionUser, policyId: string, work: (tx: Tx, who: Who) => Promise<T>): Promise<NextResponse> {
  await assertActiveLicense(session.tenantId, session.roles);
  await requirePolicyCare(session);
  const out = await withTenant(session.tenantId, async (tx) => {
    if (!(await loadViewablePolicy(tx, session, policyId))) throw Object.assign(new Error("Not found"), { status: 404 });
    return work(tx, { tenantId: session.tenantId, userId: session.userId });
  });
  return NextResponse.json(out ?? { ok: true });
}

/** The first problem with a body, in plain words. */
export const badBody = (error: { issues: Array<{ message: string }> }) => NextResponse.json({ error: error.issues[0]?.message ?? "Check what you entered." }, { status: 400 });
