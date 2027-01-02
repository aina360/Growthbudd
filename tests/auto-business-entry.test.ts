/**
 * Settings → Task templates → Automatic business entries: off, a Financial task
 * makes no new Business entry. On (or never set) is how every firm stood.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { autoBusinessEntryOn } from "@/lib/business/auto-entry";
import { bookBusinessFromLines, bookBusinessFromTask, rebookBusinessFromLines } from "@/lib/tasks/book-business";

/** A firm with the switch off: anything but reading the switch would fail the test. */
const off = { execute: async () => ({ rows: [{ on: false }] }) } as any;
const ctx = { tenantId: "t", userId: "u", roles: ["owner"] };
const line = { requestKey: "purchase", investorId: "i", schemeName: "A Fund", amount: 5000 } as any;

describe("automatic business entries", () => {
  it("is on for a firm that never chose", async () => {
    expect(await autoBusinessEntryOn({ execute: async () => ({ rows: [] }) }, "t")).toBe(true);
    expect(await autoBusinessEntryOn(off, "t")).toBe(false);
  });

  it("off, a new task books nothing", async () => {
    expect(await bookBusinessFromLines(off, ctx, { taskId: "k", title: "x", lines: [line] })).toEqual({ entryIds: [] });
    expect(await bookBusinessFromTask(off, ctx, { taskId: "k", type: "purchase", title: "x", investorId: "i", rows: [line] }))
      .toEqual({ booked: false, reason: "off" });
  });

  it("off, editing a task that has no entry makes none, whatever the person's role", async () => {
    const r = await rebookBusinessFromLines(off, { ...ctx, roles: ["viewer"] }, { taskId: "k", title: "x", entryIds: [], before: [], after: [line] });
    expect(r).toMatchObject({ entryIds: [], added: 0, left: 0 });
  });

  it("is a switch only the owner changes, in Settings", () => {
    const route = readFileSync(join(__dirname, "..", "src/app/api/settings/auto-tasks/route.ts"), "utf8");
    expect(route).toContain("z.object({ businessEntry: z.boolean() }).strict()");
    expect(route).toContain('session.roles?.includes("owner")');
  });
});
