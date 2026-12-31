/** GET /api/chat/people — everyone in the firm I can write to. */

import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { chatCaller } from "@/lib/chat/http";
import { listPeople } from "@/lib/chat/service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    requireCap(session.roles, "chat.use", session.permissions);
    const { me, run } = await chatCaller(session);
    return NextResponse.json({ people: await run((tx) => listPeople(tx, me)) });
  } catch (err) {
    return handleApiError(err);
  }
}
