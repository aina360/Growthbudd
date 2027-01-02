import { handleApiError } from "@/lib/api/error-handler";
/**
 * POST /api/devices/test   Body: { expoPushToken }
 *   Sends one test alert to the caller's OWN phone and answers with what became of
 *   it (lib/push/expo.ts testPush), so a phone that stays silent can say why.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { testPush } from "@/lib/push/expo";

export const dynamic = "force-dynamic";

const Body = z.object({ expoPushToken: z.string().min(10).max(255) });
/** One at a time for a person: each waits a few seconds for Apple / Google. */
const busy = new Set<string>();

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "expoPushToken required" }, { status: 400 });
    if (busy.has(session.userId)) return NextResponse.json({ error: "A test alert is already on its way." }, { status: 429 });
    busy.add(session.userId);
    try {
      return NextResponse.json(await testPush(session.tenantId, session.userId, parse.data.expoPushToken));
    } finally {
      busy.delete(session.userId);
    }
  } catch (err) {
    return handleApiError(err);
  }
}
