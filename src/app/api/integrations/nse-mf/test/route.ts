/**
 * POST /api/integrations/nse-mf/test — prove the saved NSE MF Invest keys.
 *
 * 1. The login: a harmless report call (today's orders) — answers in UAT and
 *    Live, so it proves the keys, the member code and the whitelisted IP.
 * 2. In Live only, the KYC report too, with the typed PAN or that of a client
 *    registered on NSE: its answer is shown, and it never changes a client.
 *
 * The result is noted on the connection so the Settings card can show it.
 * Owner only.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { requireSession } from "@/lib/auth/session";
import { withTenant } from "@/db/client";
import { getNseCredentials, noteNseState } from "@/lib/kyc/credentials";
import { testNseConnection } from "@/lib/kyc/refresh";
import { PAN_RE } from "@/lib/kyc/nse-status";
import { testNseLogin } from "@/lib/nse/service";

export const dynamic = "force-dynamic";

const Body = z.object({ pan: z.string().trim().max(10).optional() });

const AUTH_HINT =
  "NSE refused the login. Check the Login User ID, API Secret, License Key and member code, and that NSE has whitelisted this server's IP for that user.";

export async function POST(req: NextRequest) {
  const session = await requireSession();
  if (!session.roles.includes("owner")) {
    return NextResponse.json({ error: "Only the firm owner can test the NSE connection." }, { status: 403 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  const typed = parsed.success ? (parsed.data.pan ?? "").toUpperCase() : "";
  if (typed && !PAN_RE.test(typed)) return NextResponse.json({ error: "That is not a valid PAN." }, { status: 400 });

  const pre = await withTenant(session.tenantId, async (tx) => {
    const creds = await getNseCredentials(tx, session.tenantId);
    let pan = typed;
    if (!pan && creds?.env === "live") {
      const r = await tx.execute(sql`
        SELECT upper(btrim(pan)) AS pan FROM investors
         WHERE tenant_id = ${session.tenantId}::uuid AND deleted_at IS NULL AND merged_into_id IS NULL
           AND nse_ucc_code IS NOT NULL
           AND upper(btrim(pan)) ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'
         ORDER BY updated_at DESC LIMIT 1`);
      pan = String((r.rows[0] as { pan?: string } | undefined)?.pan ?? "");
    }
    return { creds, pan };
  });
  if (!pre.creds) return NextResponse.json({ error: "Save the NSE credentials first." }, { status: 400 });

  const login = await testNseLogin(pre.creds);
  const now = new Date().toISOString();
  if (!login.ok) {
    await withTenant(session.tenantId, (tx) =>
      noteNseState(tx, session.tenantId, { lastTestAt: now, lastTestOk: false, lastError: login.error, lastErrorAt: now })
    );
    const hint =
      login.kind === "auth"
        ? AUTH_HINT
        : login.kind === "network"
          ? "NSE did not answer. If this keeps happening, the server's IP may not be whitelisted yet."
          : null;
    return NextResponse.json({ ok: false, error: login.error, hint });
  }

  let kyc: { ok: boolean; remark?: string | null; kra?: string | null; error?: string } | null = null;
  if (pre.creds.env === "live" && pre.pan) {
    const k = await testNseConnection(session.tenantId, pre.creds, pre.pan);
    kyc = k.ok ? { ok: true, remark: k.remark, kra: k.kra } : { ok: false, error: k.message };
  }
  // The login passed; a KYC-service hiccup is noted but does not fail the connection.
  await withTenant(session.tenantId, (tx) =>
    noteNseState(tx, session.tenantId, {
      lastTestAt: now,
      lastTestOk: true,
      lastError: kyc && !kyc.ok ? `KYC check: ${kyc.error}` : null,
      lastErrorAt: kyc && !kyc.ok ? now : null,
    })
  );
  return NextResponse.json({ ok: true, kyc });
}
