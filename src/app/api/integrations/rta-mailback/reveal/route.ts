/**
 * POST /api/integrations/rta-mailback/reveal { source: "cams" | "kfintech", index }
 *
 * Returns ONE saved ZIP password in plain text so the person who saved it can see exactly what the
 * importer will try on an archive (the "eye" on Settings → Integrations → RTA Mailback). The list
 * endpoint still never carries a password.
 *
 *   - Owner / `settings.users` only: stricter than saving one (`transactions.execute`), because this
 *     hands a secret back.
 *   - The person types their OWN sign-in password again for each reveal (NDA v3.1 clause 8.2:
 *     a stored credential is shown only after additional authentication). A wrong one is
 *     refused and audited; 10 tries per person per 15 minutes.
 *   - Each reveal is audited (who, which registrar, which entry — never the text).
 *   - `Cache-Control: no-store`; the page hides the value again after 30 seconds.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { enforceKeyed } from "@/lib/rate-limit";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { getMailbackPasswords, listPasswordEntries } from "@/lib/rta/mailback-config";

export const dynamic = "force-dynamic";

const Body = z.object({
  source: z.enum(["cams", "kfintech"]),
  index: z.number().int().min(0).max(30),
  currentPassword: z.string().min(1).max(200),
});

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  const session = await requireSession();
  if (!can(session.roles, "settings.users", session.permissions)) {
    return NextResponse.json({ error: "Only the owner can view a saved password." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const limited = enforceKeyed("rta_mailback.reveal", `user:${session.userId}`, { limit: 10, windowSec: 15 * 60 });
  if (limited) return limited;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Type your own sign-in password to view a saved password." }, { status: 400, headers: NO_STORE });
  }
  const { source, index, currentPassword } = parsed.data;

  const found = await withTenant(session.tenantId, async (tx) => {
    const [u] = await tx.select({ hash: users.passwordHash }).from(users).where(eq(users.id, session.userId)).limit(1);
    const ok = !!u?.hash && (await bcrypt.compare(currentPassword, u.hash));
    if (!ok) {
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "rta_mailback.password_view_refused",
        entityType: "tenant_integration",
        entityId: session.tenantId,
        after: { source, index, reason: "wrong_sign_in_password" },
        ...clientMetaFromHeaders(req.headers),
      });
      return "denied" as const;
    }
    const pw = await getMailbackPasswords(tx, session.tenantId);
    const entry = listPasswordEntries(pw, source)[index];
    if (!entry) return null;
    await recordAudit(tx, {
      tenantId: session.tenantId,
      actorUserId: session.userId,
      action: "rta_mailback.password_viewed",
      entityType: "tenant_integration",
      entityId: session.tenantId,
      after: { source, index, label: entry.label, reauthenticated: true },
      ...clientMetaFromHeaders(req.headers),
    });
    return entry;
  });
  if (found === "denied") {
    return NextResponse.json({ error: "That is not your sign-in password." }, { status: 401, headers: NO_STORE });
  }
  if (!found) {
    return NextResponse.json({ error: "No such saved password." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json({ password: found.password, label: found.label }, { headers: { "Cache-Control": "no-store" } });
}
