/**
 * GET /api/comms/whatsapp-chats?q=&awaiting=1 — the WhatsApp Chats list
 * (lib/comms/whatsapp-inbox.ts). Same gate as the Communications page.
 */

import { NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { canViewComms } from "@/lib/comms/inbox-scope";
import { listWhatsAppChats } from "@/lib/comms/whatsapp-inbox";
import { handleApiError } from "@/lib/api/error-handler";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    if (!canViewComms(session)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    const u = new URL(req.url);
    const list = await withTenant(session.tenantId, (tx) =>
      listWhatsAppChats(tx, session, {
        q: (u.searchParams.get("q") ?? "").slice(0, 80),
        awaiting: u.searchParams.get("awaiting") === "1",
      }),
    );
    return NextResponse.json(list, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return handleApiError(e);
  }
}
