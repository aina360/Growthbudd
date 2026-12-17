/**
 * The WhatsApp chat with one client or lead, live from Vartify
 * (lib/comms/vartify-chat.ts — the firm's token stays on the server).
 *
 *   GET  ?type=investor|lead&id=<uuid>[&page=N][&read=1]
 *        → { connected, conversationId, messages, page, lastPage,
 *            windowOpen, windowClosesAt }
 *        No page = the newest 50. read=1 clears unread in Vartify and sends
 *        the client blue ticks (the chat sends it once, when it opens).
 *        The customer's messages Vartify has and the CRM lacks are recorded
 *        (lib/comms/whatsapp-chat.ts recordInbound).
 *   POST multipart { type, id, file, caption? } → send a file (sendChatFile).
 *
 * Text and template sends stay on POST /api/comms/whatsapp-thread (dispatch).
 * Not connected → { connected: false }, and the chat shows the CRM's own record.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { findConversation, loadThread, markConversationRead, vartifyConfigFor } from "@/lib/comms/vartify-chat";
import { ATTACH_ACCEPT, ATTACH_MAX_BYTES, windowClosesAt } from "@/lib/comms/vartify-chat-core";
import { loadChatSubject, recordInbound, sendChatFile } from "@/lib/comms/whatsapp-chat";
import { markClientContacted } from "@/lib/investors/client-page-tidy";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const sp = new URL(req.url).searchParams;
    const type = sp.get("type");
    const id = sp.get("id") ?? "";
    if ((type !== "investor" && type !== "lead") || !UUID.test(id)) {
      return NextResponse.json({ error: "type (investor|lead) + id required" }, { status: 400 });
    }
    const page = Number(sp.get("page")) > 0 ? Math.floor(Number(sp.get("page"))) : undefined;

    const { subject, cfg } = await withTenant(session.tenantId, async (tx) => ({
      subject: await loadChatSubject(tx, session, type, id),
      cfg: await vartifyConfigFor(tx, session.tenantId),
    }));
    if (!cfg) return NextResponse.json({ connected: false });
    if (!subject.phone) return NextResponse.json({ connected: true, conversationId: null, messages: [], noPhone: true });

    const conv = await findConversation(cfg, session.tenantId, subject.phone);
    if (!conv.conversationId) {
      return NextResponse.json({ connected: true, conversationId: null, messages: [], page: 1, lastPage: 1, windowOpen: false, windowClosesAt: null });
    }
    const thread = await loadThread(cfg, session.tenantId, conv.conversationId, page);
    if (!page) {
      await withTenant(session.tenantId, (tx) => recordInbound(tx, session.tenantId, subject, thread.messages)).catch((e) =>
        console.warn("[whatsapp-chat] could not record inbound:", e?.message),
      );
      if (sp.get("read") === "1") await markConversationRead(cfg, conv.conversationId, session.tenantId);
    }
    return NextResponse.json({
      connected: true,
      conversationId: conv.conversationId,
      messages: thread.messages,
      page: thread.page,
      lastPage: thread.lastPage,
      windowOpen: thread.windowOpen,
      windowClosesAt: thread.windowOpen ? windowClosesAt(thread.lastInboundAt) : null,
    });
  } catch (err: any) {
    if (err?.status === 429) return NextResponse.json({ error: err.message, retry: true }, { status: 429 });
    if (/^Vartify/.test(String(err?.message ?? ""))) return NextResponse.json({ error: err.message }, { status: 502 });
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "communication.send", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);

    const form = await req.formData().catch(() => null);
    const type = String(form?.get("type") ?? "");
    const id = String(form?.get("id") ?? "");
    const file = form?.get("file");
    const caption = String(form?.get("caption") ?? "").trim().slice(0, 1024);
    if ((type !== "investor" && type !== "lead") || !UUID.test(id)) {
      return NextResponse.json({ error: "type (investor|lead) + id required" }, { status: 400 });
    }
    if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose a file to send." }, { status: 400 });
    if (file.size > ATTACH_MAX_BYTES) return NextResponse.json({ error: "WhatsApp files can be up to 20 MB." }, { status: 400 });
    if (!ATTACH_ACCEPT.includes(file.type)) {
      return NextResponse.json({ error: "WhatsApp takes photos, videos, audio, PDF and Office files." }, { status: 400 });
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const result = await sendChatFile(session, type, id, { bytes, name: file.name || "file", type: file.type }, caption);
    if (type === "investor" && (result.status === "sent" || result.status === "queued")) await markClientContacted(session.tenantId, id);
    return NextResponse.json(result, { status: result.status === "failed" ? 502 : 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
