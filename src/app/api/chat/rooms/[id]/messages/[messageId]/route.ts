/**
 * PATCH /api/chat/rooms/[id]/messages/[messageId] {deleted: true} — take back my
 * own message. A PATCH because "Delete records" is about the firm's records,
 * not one's own words (lib/auth/record-delete.ts).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { badRequest, chatCaller, idOr404 } from "@/lib/chat/http";
import { deleteMessage } from "@/lib/chat/service";
import { deleteObject } from "@/lib/storage/s3";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; messageId: string }> }) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "chat.use", session.permissions);
    const { me, run } = await chatCaller(session, { write: true });
    const p = await params;
    const [id, messageId] = [idOr404(p.id), idOr404(p.messageId)];
    const b = (await req.json().catch(() => null)) as { deleted?: unknown } | null;
    if (b?.deleted !== true) throw badRequest("Check the details.");
    const keys = await run((tx) => deleteMessage(tx, me, id, messageId));
    await Promise.all(keys.map((k) => deleteObject(k).catch(() => {})));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
