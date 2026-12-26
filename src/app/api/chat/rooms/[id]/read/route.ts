/** POST /api/chat/rooms/[id]/read {seq} — I have seen the chat up to here. */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { badRequest, chatCaller, idOr404 } from "@/lib/chat/http";
import { markRead } from "@/lib/chat/service";

export const dynamic = "force-dynamic";

const Body = z.object({ seq: z.number().int().min(0).max(2_000_000_000) });

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "chat.use", session.permissions);
    const { me, run } = await chatCaller(session);
    const id = idOr404((await params).id);
    const b = Body.safeParse(await req.json().catch(() => null));
    if (!b.success) throw badRequest("Check the details.");
    await run((tx) => markRead(tx, me, id, b.data.seq));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
