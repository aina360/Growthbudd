/** "ok" on a ticket only means Expo took the message: what Apple / Google said comes in the receipt. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ devices: [] as Array<Record<string, unknown>>, updates: [] as string[] }));
vi.mock("@/db/client", () => ({
  withTenant: vi.fn(async (_t: string, run: (tx: unknown) => unknown) => run({
    execute: async (q: { queryChunks?: unknown[] }) => {
      const text = JSON.stringify(q.queryChunks ?? "");
      if (/UPDATE devices/.test(text)) { db.updates.push(text); return { rows: [] }; }
      return { rows: db.devices };
    },
  })),
}));
import { sendPush, testPush } from "@/lib/push/expo";

const iphone = { id: "00000000-0000-4000-8000-000000000001", expo_push_token: "ExponentPushToken[a]", platform: "ios", app_version: "1.9.1" };
const user = "00000000-0000-4000-8000-0000000000aa";
/** Answers per address: the ticket first, then each look at the receipts. */
function expo(ticket: unknown, ...receipts: unknown[]) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url.endsWith("getReceipts") ? "receipts" : "send");
    return new Response(JSON.stringify(url.endsWith("getReceipts") ? { data: receipts.length > 1 ? receipts.shift() : receipts[0] ?? {} } : { data: [ticket] }));
  });
  return asked;
}
const ok = { status: "ok", id: "t1" };
const no = (error: string) => ({ t1: { status: "error", message: "x", details: { error } } });
let warned: string[];
beforeEach(() => { db.devices = [iphone]; db.updates = []; warned = []; vi.spyOn(console, "warn").mockImplementation((m: string) => { warned.push(m); }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("says what became of a test alert", async () => {
  const fast = [1, 1, 1];
  expo(ok, {}, { t1: { status: "ok" } });
  expect(await testPush("t", user, iphone.expo_push_token, fast)).toEqual({ result: "delivered" });
  expo(ok, no("InvalidCredentials"));
  expect(await testPush("t", user, iphone.expo_push_token, fast)).toEqual({ result: "refused", reason: "InvalidCredentials" });
  expo(ok, {});
  expect(await testPush("t", user, iphone.expo_push_token, fast)).toEqual({ result: "accepted" });
  expo({ status: "error", details: { error: "DeviceNotRegistered" } });
  expect(await testPush("t", user, iphone.expo_push_token, fast)).toEqual({ result: "refused", reason: "DeviceNotRegistered" });
  expect(db.updates).toHaveLength(1);
  vi.stubGlobal("fetch", async () => { throw new TypeError("down"); });
  expect(await testPush("t", user, iphone.expo_push_token, fast)).toEqual({ result: "unreachable" });
});

it("never tests a phone that is not this person's", async () => {
  const asked = expo(ok);
  expect(await testPush("t", user, "ExponentPushToken[someone-else]", [1])).toEqual({ result: "not_registered" });
  expect(asked).toEqual([]);
});

it("reads the receipts after an ordinary alert, logs why without the token, and stops a phone that is gone", async () => {
  vi.useFakeTimers();
  const asked = expo(ok, {}, no("DeviceNotRegistered"));
  expect(await sendPush("t", [user], { title: "Task" })).toMatchObject({ sent: 1 });
  expect(asked).toEqual(["send"]);
  await vi.advanceTimersByTimeAsync(61_000);
  expect([asked, db.updates.length]).toEqual([["send", "receipts"], 0]);
  await vi.advanceTimersByTimeAsync(16 * 60_000);
  expect([asked.length, db.updates.length]).toEqual([3, 1]);
  expect(warned).toEqual(["[push] not delivered to 1 ios: DeviceNotRegistered"]);
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(asked).toHaveLength(3);
});
