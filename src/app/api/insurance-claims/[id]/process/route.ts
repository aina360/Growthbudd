/**
 * /api/insurance-claims/[id]/process — how far a claim has come
 * (lib/insurance/claim-process; flag "insuranceClaimProcess").
 *   GET   the route, steps, clock, queries, papers and bills
 *   POST  { do: … } one action, or { do: "details" } the claim's own fields
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { openClaimProcess } from "@/lib/insurance/claim-process/api";
import { ROUTES } from "@/lib/insurance/claim-process/core";
import { act, loadClaimProcess, saveDetails } from "@/lib/insurance/claim-process/service";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

const line = (max: number) => z.string().trim().max(max);
const at = z.string().regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/).optional();
const amount = z.number().nonnegative().max(1e13);
const Act = z.discriminatedUnion("do", [
  z.object({ do: z.literal("route"), route: z.enum(ROUTES) }),
  z.object({ do: z.literal("step"), key: line(40), at, note: line(1000).optional(), ref: line(120).optional(), via: line(40).optional(), amount: amount.nullish() }),
  z.object({ do: z.literal("unstep"), key: line(40) }),
  z.object({ do: z.literal("reject"), note: line(1000) }),
  z.object({ do: z.literal("query_add"), at, details: line(2000).optional(), documents: line(2000).optional() }),
  z.object({ do: z.literal("query_reply"), id: line(40), at, note: line(2000).optional() }),
  z.object({ do: z.literal("query_told"), id: line(40) }),
  z.object({ do: z.literal("query_delete"), id: line(40) }),
  z.object({ do: z.literal("paper"), key: line(60), state: z.enum(["got", "na", ""]) }),
  z.object({ do: z.literal("paper_add"), label: line(120) }),
  z.object({ do: z.literal("paper_remove"), key: line(60) }),
  z.object({
    do: z.literal("bills"), useTotal: z.boolean().optional(),
    bills: z.array(z.object({ date: line(10), no: line(60), from: line(160), type: line(40), amount })).max(300),
  }),
  z.object({ do: z.literal("details"), fields: z.record(z.string().max(40), z.union([z.string().max(2000), z.number(), z.null()])), admissionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish() }),
]);

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const { session, id, scope } = await openClaimProcess(params);
    return NextResponse.json(await withTenant(session.tenantId, (tx) => loadClaimProcess(tx, session, id), scope));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const { session, id, scope } = await openClaimProcess(params, true);
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    const parsed = Act.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Check what you entered." }, { status: 400 });
    const a = parsed.data;
    return NextResponse.json(await withTenant(session.tenantId, (tx) => (a.do === "details" ? saveDetails(tx, session, id, a.fields, a.admissionDate) : act(tx, session, id, a)), scope));
  } catch (err) {
    return handleApiError(err);
  }
}
