import { handleApiError } from "@/lib/api/error-handler";
/**
 * POST /api/rta-imports/try-passwords  { passwords: string[], keep?: boolean }
 *
 * Try a LIST of passwords on every file the firm has refused (status rejected, or failed on its password):
 * the saved ones, the retired ones and these. Each file that opens is queued for import by itself. With `keep`,
 * a typed password that opened at least one file is saved for the automatic imports.
 *
 * Nothing is read here — the work runs in the import worker (it re-reads every kept archive) and the person is
 * told in the bell how it went. A password travels only in the queue job (as a typed password always has) and is
 * never written to the audit log or the notification.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { withTenant } from "@/db/client";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { cleanTypedPassword } from "@/lib/rta/password-variants";
import { enqueueRejectedRescan } from "@/workers/rta-import-worker";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.object({
  passwords: z.array(z.string().max(200)).min(1).max(30),
  keep: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "transactions.execute", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);

    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Type at least one password." }, { status: 400 });
    // A line break in a pasted password is a paste accident; blanks are dropped; nothing else is changed.
    const passwords = [...new Set(parsed.data.passwords.map(cleanTypedPassword).filter((p) => p.trim()))];
    if (!passwords.length) return NextResponse.json({ error: "Type at least one password." }, { status: 400 });

    await enqueueRejectedRescan(session.tenantId, "cams", {
      extraPasswords: passwords,
      keep: parsed.data.keep === true,
      notifyUserId: session.userId,
    });

    await withTenant(
      session.tenantId,
      async (tx) => {
        await recordAudit(tx, {
          tenantId: session.tenantId,
          actorUserId: session.userId,
          action: "rta_import.try_passwords",
          entityType: "rta_file_import",
          entityId: session.tenantId,
          // The count only — never a password.
          after: { passwordsTried: passwords.length, keep: parsed.data.keep === true },
          ...clientMetaFromHeaders(req.headers),
        });
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles },
    );

    return NextResponse.json({ ok: true, tried: passwords.length });
  } catch (err: any) {
    return handleApiError(err);
  }
}
