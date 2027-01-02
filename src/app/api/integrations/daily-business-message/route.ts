/**
 * The daily messages to Microsoft Teams (Settings → Integrations). Owner only.
 * `?kind=birthday` is the morning birthday list, `?kind=meetings` the evening meetings;
 * without it, the evening MF business.
 *
 *   GET   is it set up, when it goes, and today's message as it would read now
 *   POST  { action: "save", url?, sendAt } | { action: "send" } | { action: "remove" }
 *
 * The address itself is never sent back: anyone holding it can post to the chat.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { requireSession } from "@/lib/auth/session";
import { DAILY_KINDS, DAILY_MESSAGES, indiaClock, isClock, isTeamsWebhook, isWebhookUrl, type DailyKind } from "@/lib/business/daily-message/core";
import { buildMessage, dailyMessageOn, postMessage } from "@/lib/business/daily-message/send";
import { loadDailyMessage, removeDailyMessage, saveDailyMessage } from "@/lib/business/daily-message/store";
import { indiaDay } from "@/lib/tasks/daily-report/core";

export const dynamic = "force-dynamic";

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save"),
    /** Left out: keep the address already saved. */
    url: z.string().trim().max(2000).refine(isWebhookUrl, "Paste the full address, starting with https://").optional(),
    sendAt: z.string().refine(isClock, "Pick a time"),
  }),
  z.object({ action: z.literal("send") }),
  z.object({ action: z.literal("remove") }),
]);

const kindOf = (req: NextRequest): DailyKind => DAILY_KINDS.find((k) => k === req.nextUrl.searchParams.get("kind")) ?? "business";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const kind = kindOf(req);
    if (!session.roles.includes("owner") || !(await dailyMessageOn(session.tenantId, kind))) return NextResponse.json({ enabled: false });
    const today = indiaDay();
    const c = await withTenant(session.tenantId, (tx) => loadDailyMessage(tx, session.tenantId, kind));
    return NextResponse.json({
      enabled: true,
      configured: !!c?.url,
      via: c?.url ? (isTeamsWebhook(c.url) ? "Microsoft Teams" : new URL(c.url).hostname) : null,
      sendAt: c?.sendAt ?? DAILY_MESSAGES[kind].sendAt,
      failed: c?.failed?.day === today ? c.failed.error : null,
      preview: (await buildMessage(session.tenantId, kind, today)).text,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    if (!session.roles.includes("owner")) return NextResponse.json({ error: "Only the firm owner can change this." }, { status: 403 });
    const kind = kindOf(req);
    if (!(await dailyMessageOn(session.tenantId, kind))) return NextResponse.json({ error: "This is not switched on for your firm." }, { status: 403 });
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid body" }, { status: 400 });
    const body = parsed.data;
    const today = indiaDay();

    if (body.action === "send") {
      const c = await withTenant(session.tenantId, (tx) => loadDailyMessage(tx, session.tenantId, kind));
      if (!c?.url) return NextResponse.json({ error: "Save the address first." }, { status: 400 });
      const sent = await postMessage(c.url, (await buildMessage(session.tenantId, kind, today)).body(c.url));
      if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
    }

    const error = await withTenant(session.tenantId, async (tx) => {
      const c = await loadDailyMessage(tx, session.tenantId, kind, true);
      const late = (sendAt: string) => indiaClock() >= sendAt;
      if (body.action === "save") {
        const url = body.url ?? c?.url;
        if (!url) return "Paste the address first.";
        // Set after today's time: the first message goes tomorrow, not the moment it is saved.
        await saveDailyMessage(tx, session.tenantId, kind, { url, sendAt: body.sendAt, doneFor: late(body.sendAt) ? today : c?.doneFor ?? null, failed: null });
      } else if (body.action === "remove") {
        await removeDailyMessage(tx, session.tenantId, kind);
      } else if (c && late(c.sendAt)) {
        await saveDailyMessage(tx, session.tenantId, kind, { ...c, doneFor: today, failed: null });
      }
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: `integration.${DAILY_MESSAGES[kind].provider}.${body.action}`,
        entityType: "tenant", entityId: session.tenantId, ...clientMetaFromHeaders(req.headers),
      });
      return null;
    });
    if (error) return NextResponse.json({ error }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
