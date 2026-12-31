import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireRecordDelete } from "@/lib/auth/record-delete";
import { requireSession } from "@/lib/auth/session";
import { binOn, deletePolicies } from "@/lib/insurance/bin";
import { badBody } from "@/lib/insurance/policy-care/http";

export const dynamic = "force-dynamic";

const Body = z.object({ ids: z.array(z.string().uuid()).min(1, "Choose the policies").max(200, "At most 200 policies at a time") }).strict();

/** Moves the chosen policies to Trash. */
export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    requireRecordDelete(session);
    if (!(await binOn(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await assertActiveLicense(session.tenantId, session.roles);
    const body = Body.safeParse(await req.json().catch(() => ({})));
    if (!body.success) return badBody(body.error);
    return NextResponse.json(await withTenant(session.tenantId, (tx) => deletePolicies(tx, session, body.data.ids)));
  } catch (err) {
    return handleApiError(err);
  }
}
