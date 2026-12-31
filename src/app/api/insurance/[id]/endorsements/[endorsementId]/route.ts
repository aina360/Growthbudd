import { NextRequest } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { EndorsementBody } from "@/lib/insurance/policy-care/core";
import { badBody, policyWrite } from "@/lib/insurance/policy-care/http";
import { deleteEndorsement, saveEndorsement } from "@/lib/insurance/policy-care/service";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; endorsementId: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  const { id, endorsementId } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    const body = EndorsementBody.safeParse(await req.json().catch(() => ({})));
    if (!body.success) return badBody(body.error);
    return await policyWrite(session, id, (tx, who) => saveEndorsement(tx, who, id, endorsementId, body.data));
  } catch (err) {
    return handleApiError(err);
  }
}

/** Removes the record; what an issued one changed on the policy stays. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { id, endorsementId } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    requireCap(session.roles, "records.delete", session.permissions);
    return await policyWrite(session, id, async (tx, who) => { await deleteEndorsement(tx, who, id, endorsementId); });
  } catch (err) {
    return handleApiError(err);
  }
}
