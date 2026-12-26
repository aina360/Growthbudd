/** GET /api/chat — my chats, newest first, with unread counts. The chat panel polls it. */

import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { chatCaller } from "@/lib/chat/http";
import { listRooms } from "@/lib/chat/service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    requireCap(session.roles, "chat.use", session.permissions);
    const { me, run } = await chatCaller(session);
    return NextResponse.json({ rooms: await run((tx) => listRooms(tx, me)) });
  } catch (err) {
    return handleApiError(err);
  }
}
