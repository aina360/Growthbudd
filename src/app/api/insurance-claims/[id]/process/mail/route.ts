/**
 * /api/insurance-claims/[id]/process/mail — the intimation to the insurer, the
 * claim form to the client, or a query to the client.
 *   GET   ?kind=&query=  the mail as it would go, blanks marked
 *   POST  sends it as the person left it
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { openClaimProcess } from "@/lib/insurance/claim-process/api";
import { MAIL_KINDS } from "@/lib/insurance/claim-process/core";
import { draftClaimMail, sendClaimMail } from "@/lib/insurance/claim-process/service";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
const Kind = z.enum(MAIL_KINDS);
const Send = z.object({
  kind: Kind, queryId: z.string().max(40).optional(), to: z.string().trim().min(3).max(500), subject: z.string().trim().min(1).max(250), body: z.string().trim().min(1).max(10_000), attachForm: z.boolean().default(false),
});

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const { session, id, scope } = await openClaimProcess(params, true);
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    const kind = Kind.safeParse(req.nextUrl.searchParams.get("kind"));
    if (!kind.success) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(await withTenant(session.tenantId, (tx) => draftClaimMail(tx, session, id, kind.data, req.nextUrl.searchParams.get("query") ?? undefined), scope));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const { session, id } = await openClaimProcess(params, true);
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    const parsed = Send.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "The mail needs an address, a subject and a message." }, { status: 400 });
    return NextResponse.json(await sendClaimMail(session, id, parsed.data));
  } catch (err) {
    return handleApiError(err);
  }
}
