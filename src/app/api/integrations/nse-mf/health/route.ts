/**
 * POST /api/integrations/nse-mf/health — run the NSE health check
 * (lib/nse/health.ts): every report call the CRM makes, the firm's own
 * settings, and on UAT keys a test client registered (UCC + FATCA) and a test
 * purchase placed and cancelled. Owner only, like the connection itself.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { runNseHealthCheck } from "@/lib/nse/health";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const Body = z.object({
  testClientCode: z.string().trim().max(20).optional().nullable(),
  testSchemeCode: z.string().trim().max(40).optional().nullable(),
  testAmount: z.number().positive().max(100000).optional().nullable(),
  testPan: z.string().trim().regex(/^[A-Za-z]{5}\d{4}[A-Za-z]$/).optional().nullable().or(z.literal("")),
  testRegister: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  const session = await requireSession();
  if (!session.roles.includes("owner")) {
    return NextResponse.json({ error: "Only the firm owner can run the NSE health check." }, { status: 403 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Check the test details." }, { status: 400 });
  const r = await runNseHealthCheck(session.tenantId, session.userId, parsed.data);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
  return NextResponse.json({ ok: true, healthy: r.healthy, result: r.result });
}
