import { NextRequest } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { EndorsementBody } from "@/lib/insurance/policy-care/core";
import { badBody, policyWrite } from "@/lib/insurance/policy-care/http";
import { saveEndorsement } from "@/lib/insurance/policy-care/service";

export const dynamic = "force-dynamic";

/** Record an endorsement on a policy; one entered as issued changes the policy. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    const body = EndorsementBody.safeParse(await req.json().catch(() => ({})));
    if (!body.success) return badBody(body.error);
    return await policyWrite(session, id, (tx, who) => saveEndorsement(tx, who, id, null, body.data));
  } catch (err) {
    return handleApiError(err);
  }
}
