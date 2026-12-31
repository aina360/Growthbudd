import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { badBody } from "@/lib/insurance/policy-care/http";
import { changeOwner, policyOwners, requirePolicyCare, setsOwner } from "@/lib/insurance/policy-care/service";

export const dynamic = "force-dynamic";

/** The people a policy can belong to, for whoever may choose; empty for anyone else. */
export async function GET() {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.view", session.permissions);
    await requirePolicyCare(session);
    const owners = setsOwner(session) ? await withTenant(session.tenantId, (tx) => policyOwners(tx, session.tenantId)) : [];
    return NextResponse.json({ owners });
  } catch (err) {
    return handleApiError(err);
  }
}

const Body = z.object({ ids: z.array(z.string().uuid()).min(1, "Choose the policies").max(200, "At most 200 policies at a time"), ownerId: z.string().uuid("Choose the owner") }).strict();

/** Change the owner of the chosen policies. */
export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    await requirePolicyCare(session);
    const body = Body.safeParse(await req.json().catch(() => ({})));
    if (!body.success) return badBody(body.error);
    const moved = await withTenant(session.tenantId, (tx) => changeOwner(tx, session, [...new Set(body.data.ids)], body.data.ownerId));
    return NextResponse.json({ moved });
  } catch (err) {
    return handleApiError(err);
  }
}
