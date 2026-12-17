import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nfoClosed, nfoDate, nfoIdsFromList, nfoOpen, nfoText, parseNfoDetail } from "@/lib/mf/nfo-core";

describe("AMFI NFO pages", () => {
  it("reads a detail page", () => {
    const html = readFileSync(join(__dirname, "fixtures", "nfo-detail.html"), "utf8");
    const r = parseNfoDetail("14667", html)!;
    expect(r.amcName).toBe("Axis Mutual Fund");
    expect(r.schemeName).toBe("Axis Nifty MidSmallcap 400 Index Fund");
    expect(r.schemeType).toBe("Open Ended");
    expect(r.schemeCategory).toBe("Index Funds - Equity Funds");
    expect(r.opensOn).toBe("2026-12-14");
    expect(r.closesOn).toBe("2026-12-28");
    expect(r.offerPrice).toMatch(/10/);
    expect(r.minAmount).toMatch(/100/);
    expect(r.website).toBe("https://www.axismf.com");
    expect(r.sidUrl).toBe("https://portal.amfiindia.com/spages/14667.pdf");
  });
  it("finds the ids on the list page", () => {
    expect(nfoIdsFromList('<a href="nfo.aspx?intId=14619">A</a><a href="nfo.aspx?intId=14667">B</a><a href="nfo.aspx?intId=14619">A</a>')).toEqual(["14619", "14667"]);
  });
  it("dates and openness", () => {
    expect(nfoDate("5-Jan-2027")).toBe("2027-01-05");
    expect(nfoDate("")).toBeNull();
    expect(nfoOpen({ closesOn: "2026-12-28" }, "2026-12-28")).toBe(true);
    expect(nfoOpen({ closesOn: "2026-12-27" }, "2026-12-28")).toBe(false);
  });
  it("ignores a page with no scheme", () => {
    expect(parseNfoDetail("1", "<table><tr><td>x</td></tr></table>")).toBeNull();
  });
});

describe("NFO wording on a proposal", () => {
  const n = { amfiId: "1", opensOn: "2026-12-11", closesOn: "2026-12-24", offerPrice: "10", minAmount: "Rs. 100/-", schemeType: "Open Ended", sidUrl: null };
  it("says when it closes", () => {
    expect(nfoText(n, "2026-12-17")).toBe("New fund offer, open till 24 Dec 2026 · offer price ₹10 per unit · minimum Rs. 100/-");
    expect(nfoText(n, "2026-12-25")).toMatch(/closed on 24 Dec 2026/);
    expect(nfoClosed(n, "2026-12-24")).toBe(false);
    expect(nfoClosed(n, "2026-12-25")).toBe(true);
  });
});
