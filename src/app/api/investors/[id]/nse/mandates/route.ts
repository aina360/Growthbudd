/**
 * POST /api/investors/[id]/nse/mandates — register a NACH (X, physical / scan)
 * or eNACH (E) mandate on NSE for this client, on a bank already on the
 * client's NSE record (bankIndex — the account number is read from NSE on the
 * server) or a typed account. The full account number is never stored.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { withTenant } from "@/db/client";
import { loadNseClient } from "@/lib/nse/access";
import { registerMandate } from "@/lib/nse/service";

export const dynamic = "force-dynamic";

const Body = z.object({
  amount: z.coerce.number().positive().max(1e9),
  mandateType: z.enum(["X", "E"]),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  bankIndex: z.coerce.number().int().min(1).max(5).nullable().optional(),
  accountNo: z.string().trim().max(40).nullable().optional(),
  accountType: z.enum(["SB", "CB", "NE", "NO"]).optional(),
  ifsc: z.string().trim().max(11).nullable().optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "nse.transact", session.permissions);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Check the mandate details." }, { status: 400 });
    if (!parsed.data.bankIndex && !parsed.data.accountNo) return NextResponse.json({ error: "Pick the client's bank or type the account." }, { status: 400 });
    const a = await withTenant(session.tenantId, (tx) => loadNseClient(tx, session, id, "act"));
    if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status });
    const r = await registerMandate(session.tenantId, session.userId, id, parsed.data);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
    return NextResponse.json({ mandate: r.mandate, link: r.link });
  } catch (e) {
    return handleApiError(e);
  }
}
