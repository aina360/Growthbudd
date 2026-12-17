/**
 * One file from a client's WhatsApp chat, streamed from Vartify with the
 * firm's token.
 *
 *   GET ?type=investor|lead&id=<uuid>&msg=<vartify message id>[&download=1]
 *
 * The viewer must be allowed the client / lead, and the message must belong to
 * THAT client's conversation — Vartify's token reaches the whole firm's inbox,
 * so a bare message id would otherwise open another client's file.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { fetchMedia, findConversation, messageInConversation, vartifyConfigFor } from "@/lib/comms/vartify-chat";
import { loadChatSubject } from "@/lib/comms/whatsapp-chat";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Shown in the page; anything else is offered as a download. */
const INLINE = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|3gpp)|audio\/(ogg|mpeg|mp4|aac|amr)|application\/pdf)\b/i;

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const sp = new URL(req.url).searchParams;
    const type = sp.get("type");
    const id = sp.get("id") ?? "";
    const msg = sp.get("msg") ?? "";
    if ((type !== "investor" && type !== "lead") || !UUID.test(id) || !/^\d{1,18}$/.test(msg)) {
      return NextResponse.json({ error: "bad request" }, { status: 400 });
    }
    const { subject, cfg } = await withTenant(session.tenantId, async (tx) => ({
      subject: await loadChatSubject(tx, session, type, id),
      cfg: await vartifyConfigFor(tx, session.tenantId),
    }));
    if (!cfg || !subject.phone) return NextResponse.json({ error: "not found" }, { status: 404 });
    const conv = await findConversation(cfg, session.tenantId, subject.phone);
    if (!conv.conversationId || !(await messageInConversation(cfg, session.tenantId, conv.conversationId, msg))) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    const file = await fetchMedia(cfg, msg);
    const inline = !sp.get("download") && INLINE.test(file.contentType);
    const name = (file.filename ?? `whatsapp-${msg}`).replace(/["\r\n]/g, "");
    return new NextResponse(new Uint8Array(file.bytes), {
      headers: {
        "Content-Type": inline ? file.contentType : "application/octet-stream",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
