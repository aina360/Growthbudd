import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireRecordDelete } from "@/lib/auth/record-delete";
import { binOn } from "@/lib/insurance/bin";
import { openSettings } from "@/lib/insurance/claim-process/api";
import { changeClaimOwner, deleteClaims } from "@/lib/insurance/claim-process/bulk";
import { badBody } from "@/lib/insurance/policy-care/http";
import { deleteObject } from "@/lib/storage/s3";

export const dynamic = "force-dynamic";

const ids = z.array(z.string().uuid()).min(1, "Choose the claims").max(200, "At most 200 claims at a time");
const Body = z.discriminatedUnion("do", [
  z.object({ do: z.literal("owner"), ids, ownerId: z.string().uuid("Choose the owner") }).strict(),
  z.object({ do: z.literal("delete"), ids }).strict(),
]);

/** POST /api/insurance-claims/bulk — the ticked claims get one owner, or are deleted. */
export async function POST(req: NextRequest) {
  try {
    const { session, scope } = await openSettings(true);
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    const body = Body.safeParse(await req.json().catch(() => ({})));
    if (!body.success) return badBody(body.error);
    const b = body.data, chosen = [...new Set(b.ids)];
    if (b.do === "owner") return NextResponse.json({ moved: await withTenant(session.tenantId, (tx) => changeClaimOwner(tx, session, chosen, b.ownerId), scope) });
    // Sent as a POST, so the delete permission is asked for here.
    requireRecordDelete(session);
    const bin = await binOn(session);
    const { deleted, files } = await withTenant(session.tenantId, (tx) => deleteClaims(tx, session, chosen, bin), scope);
    for (const key of files) await deleteObject(key).catch(() => {});
    return NextResponse.json({ deleted });
  } catch (err) {
    return handleApiError(err);
  }
}
