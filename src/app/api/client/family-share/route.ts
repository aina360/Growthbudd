/**
 * POST /api/client/family-share { share } — an adult family member lets the
 * family head see their investments, or takes that back. Only the member
 * themself can say yes (DPDP: their data, their consent).
 */
import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { recordAudit } from "@/lib/audit";
import { familyHeadOf } from "@/lib/client-portal/family";
import { readClientSession, requestMeta } from "@/lib/client-portal/session";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const s = await readClientSession();
  if (!s) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const parsed = z.object({ share: z.boolean() }).safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const meta = await requestMeta();
  const ok = await withTenant(s.tenantId, async (tx) => {
    const head = await familyHeadOf(tx, s.tenantId, s.investorId);
    if (!head) return false;
    if (parsed.data.share) {
      await tx.execute(sql`
        INSERT INTO client_family_shares (tenant_id, member_investor_id, head_investor_id, granted_at, revoked_at)
        VALUES (${s.tenantId}::uuid, ${s.investorId}::uuid, ${head.id}::uuid, now(), NULL)
        ON CONFLICT (tenant_id, member_investor_id, head_investor_id) DO UPDATE SET granted_at = now(), revoked_at = NULL`);
    } else {
      await tx.execute(sql`
        UPDATE client_family_shares SET revoked_at = now()
         WHERE tenant_id = ${s.tenantId}::uuid AND member_investor_id = ${s.investorId}::uuid AND revoked_at IS NULL`);
    }
    await recordAudit(tx, {
      tenantId: s.tenantId, actorType: "system", action: parsed.data.share ? "client_login.family_share_granted" : "client_login.family_share_revoked",
      entityType: "investor", entityId: s.investorId, meta: { headInvestorId: head.id }, ipAddress: meta.ip ?? undefined, userAgent: meta.userAgent ?? undefined,
    });
    return true;
  });
  if (!ok) return NextResponse.json({ error: "You are not in a family with a head." }, { status: 400 });
  return NextResponse.json({ ok: true });
}
