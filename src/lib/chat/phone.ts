/**
 * Team Chat on the phone: a message reaches the people in the chat even when the
 * app is closed (2027-01-01). Sent once the answer has gone back, and only to those
 * who have not read it a few seconds later — someone with the chat open, on the web
 * or in the app, is not buzzed for what is in front of them.
 */

import { after } from "next/server";
import { withTenant } from "@/db/client";
import { sendPush } from "@/lib/push/expo";
import { newsFor } from "./service";

const READ_WAIT_MS = 4_000;

export async function pushChatNews(me: { tenantId: string; userId: string }, roomId: string, seq?: number): Promise<number> {
  const news = await withTenant(me.tenantId, (tx) => newsFor(tx, me, roomId, seq), { userId: me.userId });
  if (!news) return 0;
  const r = await sendPush(me.tenantId, news.people, {
    title: news.title, body: news.body, kind: "message", threadId: roomId,
    data: { url: `/dashboard/chat/${roomId}`, roomId },
  });
  return r.sent;
}

/** Call once the message is saved. Never delays or fails the request. */
export function tellPhones(me: { tenantId: string; userId: string }, roomId: string, seq?: number): void {
  try {
    after(async () => {
      try {
        await new Promise((done) => setTimeout(done, READ_WAIT_MS));
        await pushChatNews(me, roomId, seq);
      } catch (e) {
        console.error("[chat] phone alert failed:", (e as Error).message);
      }
    });
  } catch {
    /* no request to wait behind (a direct call) */
  }
}
