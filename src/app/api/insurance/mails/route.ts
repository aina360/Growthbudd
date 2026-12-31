/**
 * PUT /api/insurance/mails — Settings → Insurance mails. One of:
 *   { key, on }       switch a mail or alert on (from now) or off
 *   { key, wording }  the firm's own copy of a mail's wording, to edit
 *   { settings }      whose mailbox each line's mails leave from, and the office copy
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { asPerson, mailsEnabled, saveSettings, setSwitch, wordingOf } from "@/lib/insurance/mails/service";

export const dynamic = "force-dynamic";

const person = z.string().uuid().nullable();
const Body = z.union([
  z.object({ key: z.string().max(60), on: z.boolean() }).strict(),
  z.object({ key: z.string().max(60), wording: z.literal(true) }).strict(),
  z.object({ settings: z.object({
    personalSender: person, commercialSender: person,
    copyTo: z.string().trim().max(160).transform((v) => v || null).pipe(z.string().email("Enter a valid email address").nullable()),
  }).strict() }).strict(),
]);

export async function PUT(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "settings.dashboard", session.permissions);
    if (!(await mailsEnabled(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Check the email address and try again." }, { status: 400 });
    const b = parsed.data;
    const templateId = await asPerson(session, async (tx) => {
      if ("wording" in b) return wordingOf(tx, session, b.key);
      if ("on" in b) await setSwitch(tx, session, b.key, b.on);
      else await saveSettings(tx, session, b.settings);
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "on" in b ? "insurance_mail.switch" : "insurance_mail.settings",
        entityType: "insurance_mail_settings", entityId: null, after: "on" in b ? { key: b.key, on: b.on } : b.settings, ...clientMetaFromHeaders(req.headers),
      });
      return null;
    });
    return NextResponse.json({ ok: true, templateId });
  } catch (err) {
    return handleApiError(err);
  }
}
