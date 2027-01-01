import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
vi.mock("@/db/client", () => ({ withTenant: vi.fn() }));
import { pushMessage } from "@/lib/push/expo";

const phone = (platform: string, app_version: string | null) => ({ expo_push_token: "T", platform, app_version });

it("names the firm's sound to a phone that has it, and a channel only to an Android app that has it", () => {
  const msg = { title: "Asha", body: "PAN ABCDE1234F", kind: "message" as const, threadId: "r1" };
  expect(pushMessage(phone("ios", "1.9.1"), msg)).toMatchObject({ sound: "default", priority: "high", interruptionLevel: "active", threadId: "r1", body: "PAN PAN •••" });
  expect(pushMessage(phone("ios", "1.9.1"), msg)).not.toHaveProperty("channelId");
  expect(pushMessage(phone("android", "1.9.1"), msg)).not.toHaveProperty("channelId");
  expect(pushMessage(phone("android", "1.9.2"), msg)).toMatchObject({ sound: "aina_alert.wav", channelId: "messages" });
  expect(pushMessage(phone("android", "1.10.0"), { title: "Task" })).toMatchObject({ sound: "aina_alert.wav", channelId: "alerts" });
  expect(pushMessage(phone("ios", "2.0.0"), msg)).toMatchObject({ sound: "aina_alert.wav" });
  expect(pushMessage(phone("ios", "1.9.1+sound"), msg)).toMatchObject({ sound: "aina_alert.wav" });
  expect(pushMessage(phone("ios", "1.9.1+sound"), { title: "x", quiet: true }).sound).toBeNull();
  expect(pushMessage(phone("android", "1.9.1+sound"), msg)).toMatchObject({ sound: "default" });
  expect(pushMessage(phone("ios", null), msg).sound).toBe("default");
});

it("makes no sound when quiet", () => {
  expect(pushMessage(phone("android", "1.9.2"), { title: "x", quiet: true })).toMatchObject({ sound: null, channelId: "quiet", interruptionLevel: "passive" });
});

it("tells phones of a new message, a new group and people added, and of nothing else", () => {
  const src = (f: string) => readFileSync(`src/app/api/chat/rooms/${f}`, "utf8");
  expect(src("[id]/messages/route.ts")).toMatch(/if \(sent\.isNew\) tellPhones\(me, id, sent\.seq\)/);
  expect(src("route.ts")).toMatch(/if \(d\.kind === "group"\) tellPhones\(me, id\)/);
  expect(src("[id]/route.ts")).toMatch(/if \(b\.data\.action === "add"\) tellPhones\(me, id\)/);
});
