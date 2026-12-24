import { describe, expect, it } from "vitest";
import {
  CODE_MAX_SENDS_PER_HOUR, SESSION_IDLE_MS, allocationLeft, asOnLabel, canSendCode, maskDestination, mayEditFor,
  normalizeMobile, parseClientCookie, readContact, sessionAlive, typedMobile, viewableMembers, type FamilyMember,
} from "@/lib/client-portal/core";

const m = (id: string, x: Partial<FamilyMember> = {}): FamilyMember => ({ id, name: id, relation: null, isHead: false, isMinor: false, sharedWithHead: false, ...x });

describe("contact", () => {
  it("reads an Indian mobile in any shape", () => {
    expect(normalizeMobile("+91 98765-43210")).toBe("9876543210");
    expect(normalizeMobile("09876543210")).toBe("9876543210");
    expect(normalizeMobile("12345")).toBeNull();
    expect(normalizeMobile("5876543210")).toBeNull();
  });
  it("keeps the mobile field to ten digits however it is typed or pasted", () => {
    expect(typedMobile("98765 43210")).toBe("9876543210");
    expect(typedMobile("+91 98765-43210")).toBe("9876543210");
    expect(typedMobile("098765 43210")).toBe("9876543210");
    expect(typedMobile("98765432101")).toBe("9876543210"); // an eleventh digit is ignored, not shifted in
    expect(typedMobile("9198765")).toBe("9198765"); // a number that itself starts with 91, half typed
  });
  it("picks the channel from what was typed", () => {
    expect(readContact(" Ravi@Example.COM ")).toEqual({ channel: "email", destination: "ravi@example.com" });
    expect(readContact("98765 43210")).toEqual({ channel: "sms", destination: "9876543210" });
    expect(readContact("ravi@")).toBeNull();
  });
  it("masks the destination", () => {
    expect(maskDestination("sms", "9876543210")).toBe("+91 98••• ••210");
    expect(maskDestination("email", "ravi@example.com")).toBe("ra•••@example.com");
  });
});

describe("sending a code", () => {
  const now = new Date("2026-12-16T10:00:00Z");
  const ago = (s: number) => new Date(now.getTime() - s * 1000);
  it("allows the first send", () => expect(canSendCode(null, now)).toEqual({ ok: true, resetWindow: true }));
  it("makes the client wait a minute between sends", () => {
    const r = canSendCode({ sentAt: ago(20), windowStart: ago(20), sends: 1 } as any, now);
    expect(r).toMatchObject({ ok: false, reason: "wait", waitSec: 40 });
  });
  it("stops after five sends in an hour, then resets", () => {
    expect(canSendCode({ sentAt: ago(120), windowStart: ago(600), sends: CODE_MAX_SENDS_PER_HOUR } as any, now)).toMatchObject({ ok: false, reason: "too_many" });
    expect(canSendCode({ sentAt: ago(120), windowStart: ago(3700), sends: CODE_MAX_SENDS_PER_HOUR } as any, now)).toEqual({ ok: true, resetWindow: true });
  });
});

describe("session", () => {
  const now = new Date("2026-12-16T10:00:00Z");
  const base = { createdAt: new Date(now.getTime() - 3600_000), lastSeenAt: new Date(now.getTime() - 60_000), expiresAt: new Date(now.getTime() + 3600_000), revokedAt: null };
  it("is alive while used", () => expect(sessionAlive(base, now)).toBe(true));
  it("ends when idle, expired or revoked", () => {
    expect(sessionAlive({ ...base, lastSeenAt: new Date(now.getTime() - SESSION_IDLE_MS) }, now)).toBe(false);
    expect(sessionAlive({ ...base, expiresAt: now }, now)).toBe(false);
    expect(sessionAlive({ ...base, revokedAt: now }, now)).toBe(false);
  });
  it("parses only a well-formed cookie", () => {
    const t = "a".repeat(43);
    expect(parseClientCookie(`11111111-2222-3333-4444-555555555555.${t}`)).toEqual({ tenantId: "11111111-2222-3333-4444-555555555555", token: t });
    expect(parseClientCookie("x.y")).toBeNull();
    expect(parseClientCookie(undefined)).toBeNull();
  });
});

describe("family", () => {
  const head = m("h", { isHead: true });
  const minor = m("k", { isMinor: true });
  const spouse = m("s");
  const sharing = m("p", { sharedWithHead: true });
  const all = [head, minor, spouse, sharing];
  it("the head sees minors and members who shared, never the rest", () => {
    expect(viewableMembers("h", all).map((x) => x.id)).toEqual(["h", "k", "p"]);
  });
  it("a member sees only themself", () => {
    expect(viewableMembers("s", all).map((x) => x.id)).toEqual(["s"]);
    expect(viewableMembers("nobody", all)).toEqual([]);
  });
  it("edits: self, or the head for a minor", () => {
    expect(mayEditFor("s", spouse, spouse)).toBe(true);
    expect(mayEditFor("h", minor, head)).toBe(true);
    expect(mayEditFor("h", sharing, head)).toBe(false);
    expect(mayEditFor("s", minor, spouse)).toBe(false);
  });
});

describe("goal links", () => {
  it("never lets a holding go past 100% across goals", () => {
    expect(allocationLeft([])).toBe(100);
    expect(allocationLeft([60, 25.5])).toBe(14.5);
    expect(allocationLeft([70, 50])).toBe(0);
  });
  it("labels the as-on date", () => {
    const now = new Date("2026-12-16T06:00:00Z");
    expect(asOnLabel("2026-12-16", now)).toBe("today");
    expect(asOnLabel("2026-12-15", now)).toBe("yesterday");
    expect(asOnLabel("2026-12-01", now)).toBe("1 Dec 2026");
    expect(asOnLabel(null, now)).toBeNull();
  });
});
