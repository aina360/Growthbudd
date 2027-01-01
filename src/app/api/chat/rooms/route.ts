/** POST /api/chat/rooms — open the chat with one person, or start a group. */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { badRequest, chatCaller } from "@/lib/chat/http";
import { tellPhones } from "@/lib/chat/phone";
import { NewRoomBody } from "@/lib/chat/rules";
import { createGroup, openDirect } from "@/lib/chat/service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "chat.use", session.permissions);
    const { me, run } = await chatCaller(session, { write: true });
    const b = NewRoomBody.safeParse(await req.json().catch(() => null));
    if (!b.success) throw badRequest(b.error.issues[0]?.message ?? "Check the details.");
    const d = b.data;
    const id = await run((tx) => (d.kind === "direct" ? openDirect(tx, me, d.userId) : createGroup(tx, me, d.name, d.userIds)));
    if (d.kind === "group") tellPhones(me, id);
    return NextResponse.json({ id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
