/**
 * GET   /api/chat/rooms/[id] — the chat's name and people
 * PATCH /api/chat/rooms/[id] — rename, add, remove, make admin, mute, leave
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { badRequest, chatCaller, idOr404 } from "@/lib/chat/http";
import { tellPhones } from "@/lib/chat/phone";
import { RoomChange } from "@/lib/chat/rules";
import { changeRoom, getRoom } from "@/lib/chat/service";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "chat.use", session.permissions);
    const { me, run } = await chatCaller(session);
    const id = idOr404((await params).id);
    return NextResponse.json(await run((tx) => getRoom(tx, me, id)));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "chat.use", session.permissions);
    const { me, run } = await chatCaller(session, { write: true });
    const id = idOr404((await params).id);
    const b = RoomChange.safeParse(await req.json().catch(() => null));
    if (!b.success) throw badRequest(b.error.issues[0]?.message ?? "Check the details.");
    await run((tx) => changeRoom(tx, me, id, b.data));
    if (b.data.action === "add") tellPhones(me, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
