/** Investment Options, 2026-12-26: entry totals by kind, Previous page on Transactions, Platform on a Financial row. */
import { describe, expect, it } from "vitest";
import { kindTotals } from "@/lib/business/line-totals";
import { cursorOf, pageOf, parseCursor } from "@/lib/transactions/page-cursor";
import { entryDraftsOf } from "@/lib/tasks/book-business";
import { emptyLine, lineValuesOf, tableLinesOf } from "@/lib/tasks/line-values";
import { asksPlatform, type TableLine } from "@/lib/tasks/request-table-rules";

describe("what an entry comes to", () => {
  it("never adds a SIP stopped to a SIP started", () => {
    // Rajnikant's entry, which read ₹25,000.
    const t = kindTotals([{ type: "sip_stop", amount: "7500" }, { type: "sip_stop", amount: 5000 }, { type: "sip", amount: 12500 }]);
    expect(t).toEqual([
      { key: "sip", label: "SIP started", amount: 12500 },
      { key: "sip_stop", label: "SIP stopped", amount: 12500 },
      { key: "net_sip", label: "Net SIP", amount: 0 },
    ]);
  });
  it("lists only the kinds present", () => {
    expect(kindTotals([{ type: "lumpsum", amount: 100 }, { type: "additional_purchase", amount: 50.5 }])).toEqual([{ key: "lumpsum", label: "Lumpsum", amount: 150.5 }]);
    expect(kindTotals([])).toEqual([]);
  });
});

describe("paging Transactions both ways", () => {
  type Row = { date: string | null; created: string; id: string };
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  // 130 rows: one import (same microsecond) of 90, undated rows last.
  const rows: Row[] = Array.from({ length: 130 }, (_, i) => ({
    date: i < 40 ? "2026-12-20" : i < 120 ? "2026-12-19" : null,
    created: i < 90 ? "2026-12-21T01:02:03.123456Z" : "2026-12-20T01:02:03.000001Z",
    id: id(1000 - i),
  }));
  const key = (r: Row) => [r.date ?? "1970-01-01", r.created, r.id].join("|");
  /** What the page's query returns: strict tuple comparison, 51 rows, in the cursor's direction. */
  const read = (cursor: string) => {
    const c = parseCursor(cursor);
    if (!c) return pageOf(rows.slice(0, 51), 50, null);
    const at = [c.date, c.created, c.id].join("|");
    const list = c.dir === "next" ? rows.filter((r) => key(r) < at) : rows.filter((r) => key(r) > at).reverse();
    return pageOf(list.slice(0, 51), 50, c);
  };
  const ids = (p: { rows: Row[] }) => p.rows.map((r) => r.id);

  it("shows every row once going forward, and the same pages going back", () => {
    const p1 = read(""), p2 = read(p1.next), p3 = read(p2.next);
    expect([...ids(p1), ...ids(p2), ...ids(p3)]).toEqual(rows.map((r) => r.id));
    expect([p1.prev, p3.next]).toEqual(["", ""]);
    expect(ids(read(p3.prev))).toEqual(ids(p2));
    const back = read(read(p3.prev).prev);
    expect(ids(back)).toEqual(ids(p1));
    expect(back.prev).toBe("");
    expect(ids(read(back.next))).toEqual(ids(p2));
  });
  it("ignores a cursor it did not write", () => {
    expect(parseCursor("2026-12-20_2026-12-21T01:02:03.123Z_x")).toBeNull();
    expect(parseCursor("n~2026-12-20~now()~" + id(1))).toBeNull();
    expect(parseCursor(cursorOf("prev", rows[0]))).toMatchObject({ dir: "prev", id: rows[0].id });
  });
});

describe("Platform on a Financial row", () => {
  const C = "11111111-1111-4111-8111-111111111111";
  const row = (platform: string, over: Partial<TableLine> = {}) =>
    ({ investorId: C, requestKey: "purchase", schemeName: "HDFC Flexi Cap Fund", amount: 1000, platform, ...over }) as TableLine;
  const drafts = (lines: TableLine[]) =>
    [...entryDraftsOf({ title: "T", lines }, new Map([[C, { id: C, name: "A", rmId: null }]]) as any, { userId: C, today: "2026-12-26" }).values()];

  it("is asked of Financial requests only", () => {
    expect(asksPlatform("purchase")).toBe(true);
    expect(asksPlatform("sip_registration")).toBe(true);
    expect(asksPlatform("nominee_update")).toBe(false);
    expect(asksPlatform("")).toBe(false);
  });
  it("is saved for the firm with the switch, and read back", () => {
    const l = { ...emptyLine(C, "purchase"), schemeName: "HDFC Flexi Cap Fund", amount: "1000", platform: "NSE" };
    const saved = (firm: { platform?: boolean }) => (tableLinesOf([l], { clientId: C, clientName: "A", members: [] }, firm) as { lines: TableLine[] }).lines[0];
    expect(saved({ platform: true })).toMatchObject({ platform: "NSE" });
    expect(saved({})).not.toHaveProperty("platform");
    expect(lineValuesOf(row("BSE") as any).platform).toBe("BSE");
  });
  it("goes on the entry when the rows agree, else on each line", () => {
    expect(drafts([row("NSE"), row("NSE")])[0]).toMatchObject({ platform: "NSE" });
    const [e] = drafts([row("NSE"), row("BSE", { note: "urgent" })]);
    expect(e.platform).toBeNull();
    expect(e.lines.map((l) => l.notes)).toEqual(["Platform: NSE", "urgent · Platform: BSE"]);
    const [plain] = drafts([row(undefined as any)]);
    expect(plain.platform).toBeNull();
    expect(plain.lines[0].notes).toBeNull();
  });
});
