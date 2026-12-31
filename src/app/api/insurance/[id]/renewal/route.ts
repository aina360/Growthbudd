import { NextRequest } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { NotRenewedBody } from "@/lib/insurance/policy-care/core";
import { badBody, policyWrite } from "@/lib/insurance/policy-care/http";
import { markNotRenewed, reopenRenewal } from "@/lib/insurance/policy-care/service";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** The client did not renew here: lost, or renewed elsewhere, with the reason. */
export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    const body = NotRenewedBody.safeParse(await req.json().catch(() => ({})));
    if (!body.success) return badBody(body.error);
    return await policyWrite(session, id, (tx, who) => markNotRenewed(tx, who, id, body.data.outcome, body.data.reason));
  } catch (err) {
    return handleApiError(err);
  }
}

/** Undo: the policy is due for renewal again. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    return await policyWrite(session, id, (tx, who) => reopenRenewal(tx, who, id));
  } catch (err) {
    return handleApiError(err);
  }
}
