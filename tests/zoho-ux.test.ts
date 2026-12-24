/** Tags, Next / Previous, shortcuts, the chart view and live signals: the rules behind each (pure). */
import { describe, expect, it } from "vitest";
import { cleanTag, knownSpelling, readTags, suggestTags, withTag, withoutTag } from "@/lib/tags/core";
import { listHref, navWindowStart, parseListNav, placeInList } from "@/lib/list-nav/core";
import { readKey, shortcutsFor } from "@/lib/shortcuts/core";
import { bandGroups, drillHref, monthGroups, toBars } from "@/lib/list-charts/core";
import { signalNotice, type SignalMessage } from "@/lib/comms/signals";
import { compileToSql } from "@/lib/filter/compiler";
import { and, p } from "@/lib/filter/ast";

describe("tags", () => {
  it("are one tidy line with no comma, and never doubled by spelling", () => {
    expect(cleanTag("  Diwali,  gift\n2026 ")).toBe("Diwali gift 2026");
    expect(cleanTag("x".repeat(90))).toHaveLength(40);
    expect(withTag(["Diwali Gift"], "diwali  gift")).toEqual(["Diwali Gift"]);
    expect(withTag(["A"], " , ")).toEqual(["A"]);
    expect(withoutTag(["Diwali Gift", "NRI"], "DIWALI GIFT")).toEqual(["NRI"]);
    expect(knownSpelling("nri", ["NRI"])).toBe("NRI");
    expect(readTags("nope")).toEqual([]);
    expect(readTags(["a", 3, " "])).toEqual(["a"]);
  });
  it("suggest what is not on the record, a match at the start first", () => {
    expect(suggestTags(["Big NRI", "NRI", "NRO"], ["NRO"], "nr")).toEqual(["NRI", "Big NRI"]);
  });
  it("are a filter field on clients and leads", () => {
    for (const s of ["investor", "lead"]) {
      const c = compileToSql(and(p("tags", "contains", "NRI")), s as any);
      expect(JSON.stringify(c)).toContain("jsonb_array_elements_text");
      // Never null: "does not contain" must find the records with no tag too.
      expect(JSON.stringify(c)).toContain("COALESCE(string_agg");
    }
  });
});

describe("next and previous", () => {
  const nav = { ids: ["a", "b", "c"], start: 500, total: 1200, back: "/dashboard/leads?stage=new" };
  it("counts the place in the whole list, not in the window", () => {
    expect(placeInList(nav, "b")).toEqual({ position: 502, total: 1200, prev: "a", next: "c", back: nav.back });
    expect(placeInList(nav, "a")!.prev).toBeNull();
    expect(placeInList(nav, "z")).toBeNull();
  });
  it("trusts only a stored list of the right shape that stays in the CRM", () => {
    expect(parseListNav(JSON.stringify(nav))).toEqual(nav);
    expect(parseListNav(JSON.stringify({ ...nav, back: "https://evil.example" }))).toBeNull();
    expect(parseListNav("{")).toBeNull();
  });
  it("centres its window and keeps the list's own filters", () => {
    expect(navWindowStart(0)).toBe(0);
    expect(navWindowStart(2000)).toBe(1500);
    expect(listHref("/dashboard/leads", { stage: "new", q: "", page: undefined })).toBe("/dashboard/leads?stage=new");
  });
});

describe("shortcuts", () => {
  const list = shortcutsFor(["/dashboard/leads", "/dashboard/tasks?view=x"], ["/dashboard/leads/new"]);
  it("offer only what the person's own menu holds", () => {
    expect(list.map((s) => s.first + s.key)).toEqual(["gd", "gl", "gt", "nl"]);
  });
  it("read two keys, one after the other", () => {
    expect(readKey(list, null, "g")).toEqual({ act: "none", waiting: "g" });
    expect(readKey(list, "g", "L")).toEqual({ act: "go", href: "/dashboard/leads" });
    expect(readKey(list, "n", "l")).toEqual({ act: "go", href: "/dashboard/leads/new" });
    expect(readKey(list, null, "l")).toEqual({ act: "none", waiting: null });
    expect(readKey(list, "g", "c")).toEqual({ act: "none", waiting: null });
    expect(readKey(list, null, "?")).toEqual({ act: "help" });
    expect(readKey(list, null, "/")).toEqual({ act: "search" });
    expect(readKey(list, null, "j")).toEqual({ act: "next" });
    expect(readKey([], null, "n")).toEqual({ act: "none", waiting: null });
  });
});

describe("chart view", () => {
  const g = (label: string, value: number, blank = false) => ({ label, value, count: value, set: { city: label }, blank });
  const o = { order: "size" as const, measure: "count" as const, path: "/dashboard/leads", sp: { stage: "new", page: "3", by: "city", view: "chart" } };
  it("puts the biggest first and Not set last", () => {
    const bars = toBars([g("Not set", 90, true), g("Pune", 10), g("Surat", 30)], o);
    expect(bars.map((b) => b.label)).toEqual(["Surat", "Pune", "Not set"]);
    expect(bars[2].width).toBe(1);
    expect(bars[0].share).toBeCloseTo(30 / 130);
  });
  it("folds a long tail into Other, which opens nothing", () => {
    const bars = toBars(Array.from({ length: 25 }, (_, i) => g(`c${i}`, 25 - i)), { ...o, cap: 20 });
    expect(bars).toHaveLength(20);
    expect(bars[19]).toMatchObject({ label: "Other (6)", count: 6 + 5 + 4 + 3 + 2 + 1, href: null });
    expect(bars.reduce((s, b) => s + b.count, 0)).toBe(325);
  });
  it("opens the list with the filters already on, plus the bar's", () => {
    expect(drillHref(o.path, o.sp, { city: "pune" })).toBe("/dashboard/leads?stage=new&city=pune&view=table");
  });
  it("shows empty months, folds old ones, and stays inside a date filter", () => {
    const m = monthGroups([{ ym: "2026-12", count: 2, value: 2 }, { ym: "2026-10", count: 1, value: 1 }, { ym: "2023-01", count: 5, value: 5 }], { created_to: "2026-12-10" }, 3);
    expect(m.map((x) => [x.label, x.count])).toEqual([["Before Oct 2026", 5], ["Oct 2026", 1], ["Nov 2026", 0], ["Dec 2026", 2]]);
    expect(m[0].set).toEqual({ created_from: undefined, created_to: "2026-09-30" });
    expect(m[3].set).toEqual({ created_from: "2026-12-01", created_to: "2026-12-10" });
  });
  it("narrows a band by an amount filter already on", () => {
    const b = bandGroups([{ label: "a", max: 100 }, { label: "b", min: 100, max: 1000 }], [{ band: 1, count: 3, value: 900 }], { aum_min: "500" }, "aum");
    expect(b[1]).toMatchObject({ count: 3, set: { aum_min: "500", aum_max: "1000" } });
    expect(b[0].count).toBe(0);
  });
});

describe("live signals", () => {
  const m: SignalMessage = { tenant_id: "t", investor_id: "i1", lead_id: null, person: "Asha Shah", subject: "Your review", sender_id: "u1", sender_active: true, campaign_id: null, workflow_run_id: null, seconds_since_sent: 600 };
  it("tell the sender, with a link to the client", () => {
    expect(signalNotice(m, "opened")).toEqual({ userId: "u1", title: "Asha Shah opened your email", body: "Your review", linkUrl: "/dashboard/investors/i1" });
    expect(signalNotice({ ...m, investor_id: null, lead_id: "l1" }, "clicked")!.linkUrl).toBe("/dashboard/leads/l1");
  });
  it("stay quiet for campaigns, automations, scanners and people who left", () => {
    for (const x of [{ campaign_id: "c" }, { workflow_run_id: "w" }, { seconds_since_sent: 3 }, { sender_active: false }, { sender_id: null }, { investor_id: null }]) {
      expect(signalNotice({ ...m, ...x }, "opened")).toBeNull();
    }
  });
});
