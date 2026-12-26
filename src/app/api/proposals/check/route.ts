/**
 * POST /api/proposals/check   { investorId?, products }
 *
 * What the save would stamp and refuse, while the RM is still building: the
 * firm's verdict and scheme facts, the tax estimate on a switch / redemption,
 * and the firm's rules (lib/proposals/prepare). Nothing is written.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { loadViewableInvestor } from "@/lib/investors/access";
import { loadViewableFamily } from "@/lib/families/access";
import { prepareProducts } from "@/lib/proposals/prepare";
import { strip } from "@/lib/mf/scheme-performance-core";

export const dynamic = "force-dynamic";

const Body = z.object({
  investorId: z.string().uuid().nullish(),
  familyId: z.string().uuid().nullish(),
  products: z.array(z.record(z.string(), z.any())).max(100).default([]),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "proposal.write", session.permissions);
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
    const { investorId, familyId, products } = parse.data;
    const out = await withTenant(session.tenantId, async (tx) => {
      // Holdings and tax only for a client the caller may see.
      const canRead = async (id: string) => !!(await loadViewableInvestor(tx, session, id));
      const family = familyId && (await loadViewableFamily(tx, session, familyId)) ? familyId : null;
      return prepareProducts(tx, session.tenantId, products.map(strip), {
        investorId: investorId && (await canRead(investorId)) ? investorId : null,
        familyId: family,
        canRead,
      });
    });
    return NextResponse.json({
      errors: out.errors,
      lines: out.products.map((it) => ({
        firmVerdict: it.firmVerdict ?? null,
        toFirmVerdict: it.toFirmVerdict ?? null,
        schemeFacts: it.schemeFacts ?? null,
        taxEstimate: it.taxEstimate ?? null,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
