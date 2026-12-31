import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { openSettings } from "@/lib/insurance/claim-process/api";
import { importClaims } from "@/lib/insurance/claim-process/import";
import { CLAIM_IMPORT_ROWS } from "@/lib/insurance/claim-process/import-core";
import { badBody } from "@/lib/insurance/policy-care/http";

export const dynamic = "force-dynamic";

const Body = z.object({ mapping: z.record(z.string(), z.string()), rows: z.array(z.record(z.string(), z.unknown())).min(1).max(CLAIM_IMPORT_ROWS) });

export async function POST(req: NextRequest) {
  try {
    const { session, scope } = await openSettings(true);
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    const body = Body.safeParse(await req.json().catch(() => ({})));
    if (!body.success) return badBody(body.error);
    if (!Object.values(body.data.mapping).includes("client_name")) return NextResponse.json({ error: "Choose the column with the insured name." }, { status: 400 });
    const r = await withTenant(session.tenantId, (tx) => importClaims(tx, session, body.data.rows, body.data.mapping), scope);
    return NextResponse.json({ inserted: r.inserted, skipped: r.skipped, errored: r.errors.length, errors: r.errors.slice(0, 50) });
  } catch (err) {
    return handleApiError(err);
  }
}
