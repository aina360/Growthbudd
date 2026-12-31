/** POST /api/imports/wca/rfqs — WCA CRM's requests for quotation ({ rfqs, dryRun, createClients }); a preview saves nothing. Firms with both "wcaImport" and "insuranceRfq". */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { mayImportWca } from "@/lib/imports/wca/access";
import { importWcaRfqs } from "@/lib/imports/wca/rfq-run";
import { mayRaiseRfq } from "@/lib/insurance/rfq/service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const Body = z.object({ rfqs: z.array(z.record(z.string(), z.unknown())).min(1).max(5000), dryRun: z.boolean(), createClients: z.boolean() });

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    if (!(await mayImportWca(session)) || !(await mayRaiseRfq(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "That is not a WCA CRM RFQ file (.json)." }, { status: 400 });
    const { rfqs, ...opts } = parsed.data;
    return NextResponse.json(await importWcaRfqs({ tenantId: session.tenantId, userId: session.userId, branchId: session.branchId ?? null, roles: session.roles }, rfqs, opts));
  } catch (err) {
    return handleApiError(err);
  }
}
