import { beforeEach, describe, expect, it, vi } from "vitest";
import { CACHE_MS, _clearSyncCache, firmSyncCached, settingsStamp, type FirmSync } from "@/lib/mobile/sync";

const answer = (settings: string): FirmSync => ({ marks: {}, settings });

describe("the app's live sync", () => {
  beforeEach(() => _clearSyncCache());

  it("asks the database once for a firm's phones, then again after a few seconds", async () => {
    const load = vi.fn(async () => answer("a"));
    await Promise.all([firmSyncCached("t1", load, 1000), firmSyncCached("t1", load, 1000), firmSyncCached("t1", load, 1000 + CACHE_MS - 1)]);
    expect(load).toHaveBeenCalledTimes(1);
    await firmSyncCached("t1", load, 1000 + CACHE_MS);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("never answers one firm with another's", async () => {
    await firmSyncCached("t1", async () => answer("one"), 1000);
    expect((await firmSyncCached("t2", async () => answer("two"), 1000)).settings).toBe("two");
  });

  it("does not keep a failed read", async () => {
    await expect(firmSyncCached("t1", async () => { throw new Error("db"); }, 1000)).rejects.toThrow("db");
    expect((await firmSyncCached("t1", async () => answer("ok"), 1001)).settings).toBe("ok");
  });

  it("the stamp moves with the firm's settings and with the person's own access", () => {
    expect(settingsStamp("f", "p")).toBe(settingsStamp("f", "p"));
    expect(settingsStamp("f2", "p")).not.toBe(settingsStamp("f", "p"));
    expect(settingsStamp("f", "p2")).not.toBe(settingsStamp("f", "p"));
  });
});
