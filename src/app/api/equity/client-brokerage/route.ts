/**
 * Brokerage client by client on the Equity desk.
 *   GET  ?from=YYYY-MM-DD&to=YYYY-MM-DD
 *   POST { code, investorId } → whose a client code is, when its DMAT account is not on the desk.
 */

import { z } from "zod";
import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { requireAny } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { withTenant } from "@/db/client";
import { assertEquityDesk } from "@/lib/equity/access";
import { clientBrokerage, linkCode } from "@/lib/equity/brokerage-import";

export const dynamic = "force-dynamic";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)));
const Period = z.object({ from: day, to: day });
const Link = z.object({ code: z.string().trim().min(1).max(40), investorId: z.string().uuid() });

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["equity.desk", "reports.business", "reports.manage"], session.permissions);
    await assertEquityDesk(session);
    const p = Period.safeParse({ from: req.nextUrl.searchParams.get("from"), to: req.nextUrl.searchParams.get("to") });
    if (!p.success) return NextResponse.json({ error: "Choose the dates." }, { status: 400 });
    const [from, to] = [p.data.from, p.data.to].sort();
    return NextResponse.json(await withTenant(session.tenantId, async (tx) => clientBrokerage(tx, session.tenantId, from, to)));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["equity.desk", "reports.business", "reports.manage"], session.permissions);
    await assertEquityDesk(session);
    const p = Link.safeParse(await req.json().catch(() => ({})));
    if (!p.success) return NextResponse.json({ error: "Choose the client." }, { status: 400 });
    const ok = await withTenant(session.tenantId, async (tx) => linkCode(tx, session, p.data.code, p.data.investorId));
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That client was not found." }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}
