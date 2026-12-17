/**
 * GET /api/comms/whatsapp-chats?q=&awaiting=1 — the WhatsApp Chats list
 * (lib/comms/whatsapp-inbox.ts). Same gate as the Communications page.
 */

import { NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { canViewComms } from "@/lib/comms/inbox-scope";
import { listWhatsAppChats } from "@/lib/comms/whatsapp-inbox";
import { listConversations, vartifyConfigFor } from "@/lib/comms/vartify-chat";
import { handleApiError } from "@/lib/api/error-handler";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    if (!canViewComms(session)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    const u = new URL(req.url);
    // Vartify's own list (unread counts, messages sent outside the CRM) is read
    // outside the transaction and shared by the firm for 30 s. Without it the
    // page still lists everything in the CRM's log.
    const cfg = await withTenant(session.tenantId, (tx) => vartifyConfigFor(tx, session.tenantId));
    const vartify = cfg ? await listConversations(cfg, session.tenantId).catch(() => undefined) : undefined;
    const list = await withTenant(session.tenantId, (tx) =>
      listWhatsAppChats(tx, session, {
        q: (u.searchParams.get("q") ?? "").slice(0, 80),
        awaiting: u.searchParams.get("awaiting") === "1",
        vartify,
      }),
    );
    return NextResponse.json(list, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return handleApiError(e);
  }
}
