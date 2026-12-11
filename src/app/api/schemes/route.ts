import { handleApiError, isUniqueViolation } from "@/lib/api/error-handler";
/**
 * Scheme master — collection.
 *
 *   GET  /api/schemes   — list (RLS-scoped)
 *   POST /api/schemes   — manually add a scheme (for schemes not in the AMFI /
 *                          RTA feed, or bespoke entries). IC / compliance only.
 *
 * Most schemes are seeded from feeds; this is the manual escape hatch + the
 * create path for the Scheme Master catalog.
 */

import { NextRequest, NextResponse } from "next/server";
import { v4 as uuid } from "uuid";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { schemeMaster } from "@/db/schema";
import { isRegularGrowth, regularGrowthMasterSql, REGULAR_GROWTH_REFUSAL } from "@/lib/schemes/regular-growth";
import { regularGrowthOnly } from "@/lib/schemes/regular-growth-server";

export const dynamic = "force-dynamic";

const Body = z.object({
  amcCode: z.string().min(1).max(40),
  schemeCode: z.string().min(1).max(60),
  schemeName: z.string().min(2).max(300),
  // The form sends a box left blank as null, as the edit form does (PATCH accepts it too).
  category: z.string().max(120).nullish(),
  subCategory: z.string().max(120).nullish(),
  coarseCategory: z.enum(["equity", "hybrid", "debt", "liquid", "commodity", "international", "other"]).nullish(),
  plan: z.enum(["regular", "direct"]).nullish(),
  option: z.enum(["growth", "idcw_payout", "idcw_reinvest"]).nullish(),
  minInvestment: z.string().max(40).nullish(),
  minSip: z.string().max(40).nullish(),
  exitLoad: z.string().max(200).nullish(),
  riskCategory: z.string().max(40).nullish(),
  benchmark: z.string().trim().max(200).nullish(),
  isActive: z.boolean().default(true),
  isClosed: z.boolean().default(false),
});

export async function GET() {
  try {
    const session = await requireSession();
    const onlyRegularGrowth = await regularGrowthOnly(session);
    const rows = await withTenant(session.tenantId, async (tx) =>
      (await tx
        .select()
        .from(schemeMaster)
        .where(and(eq(schemeMaster.tenantId, session.tenantId), onlyRegularGrowth ? regularGrowthMasterSql("scheme_master") : undefined))
        .orderBy(desc(schemeMaster.updatedAt))
        .limit(500))
    );
    return NextResponse.json({ schemes: rows });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "compliance.edit", session.permissions);
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) {
      const first = parse.error.issues[0];
      const where = first?.path?.length ? ` (${first.path.join(".")})` : "";
      return NextResponse.json({ error: `Check the form${where}: ${first?.message ?? "invalid body"}`, issues: parse.error.issues }, { status: 400 });
    }
    const b = parse.data;
    if ((await regularGrowthOnly(session)) && !isRegularGrowth(b)) {
      return NextResponse.json({ error: REGULAR_GROWTH_REFUSAL }, { status: 400 });
    }
    const meta = clientMetaFromHeaders(req.headers);
    const id = uuid();
    try {
      await withTenant(session.tenantId, async (tx) => {
        await tx.insert(schemeMaster).values({
          id,
          tenantId: session.tenantId,
          amcCode: b.amcCode,
          schemeCode: b.schemeCode,
          schemeName: b.schemeName,
          category: b.category ?? null,
          subCategory: b.subCategory ?? null,
          coarseCategory: b.coarseCategory ?? null,
          plan: b.plan ?? null,
          option: b.option ?? null,
          minInvestment: b.minInvestment ?? null,
          minSip: b.minSip ?? null,
          exitLoad: b.exitLoad ?? null,
          riskCategory: b.riskCategory ?? null,
          benchmark: b.benchmark || null,
          isActive: b.isActive,
          isClosed: b.isClosed,
        } as any);
        await recordAudit(tx, {
          tenantId: session.tenantId,
          actorUserId: session.userId,
          action: "scheme.create",
          entityType: "scheme",
          entityId: id,
          after: { amcCode: b.amcCode, schemeCode: b.schemeCode, schemeName: b.schemeName } as any,
          ...meta,
        });
      });
    } catch (e: any) {
      if (isUniqueViolation(e, "scheme_master_unique")) {
        return NextResponse.json({ error: "a scheme with this AMC + code already exists" }, { status: 409 });
      }
      throw e;
    }
    return NextResponse.json({ id }, { status: 201 });
  } catch (err: any) {
    return handleApiError(err);
  }
}
