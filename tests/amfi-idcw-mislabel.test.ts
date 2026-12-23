import { describe, expect, it } from "vitest";
import { parseNavAll } from "@/lib/finance/nav-feed";

const HEADER = "Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date";
const names = (rows: string[]) =>
  new Map(parseNavAll([HEADER, ...rows].join("\n")).map((r) => [r.schemeCode, r.schemeName]));

describe("an IDCW option AMFI calls Growth", () => {
  it("is renamed when a namesake without a reinvestment ISIN is the real Growth", () => {
    const n = names([
      "151289;INF336L01QQ8;-;HSBC Multi Cap Fund;Regular Plan;Growth;20.7155;22-Dec-2026",
      "151292;INF336L01QR6;INF336L01QS4;HSBC Multi Cap Fund;Regular Plan;Growth;17.0293;22-Dec-2026",
      "119588;INF903J01NI3;INF903J01NJ1;Sundaram Small Cap Fund;Direct Plan;GROWTH;39.2207;22-Dec-2026",
      "119589;INF903J01NK9;-;Sundaram Small Cap Fund;Direct Plan;GROWTH;318.2398;22-Dec-2026",
    ]);
    expect(n.get("151289")).toBe("HSBC Multi Cap Fund - Regular Plan - Growth");
    expect(n.get("151292")).toBe("HSBC Multi Cap Fund - Regular Plan - IDCW");
    expect(n.get("119588")).toBe("Sundaram Small Cap Fund - Direct Plan - IDCW");
    expect(n.get("119589")).toBe("Sundaram Small Cap Fund - Direct Plan - GROWTH");
  });

  it("stays Growth when it is the only Growth row, reinvestment ISIN or not", () => {
    const n = names([
      "100058;INF209K01AC3;INF209K01AD1;Aditya Birla Sun Life Gilt Fund;Regular Plan;GROWTH;81.8687;22-Dec-2026",
      "119605;INF209K01XX1;-;Aditya Birla Sun Life Gilt Fund;Direct Plan;GROWTH;88.7974;22-Dec-2026",
    ]);
    expect(n.get("100058")).toBe("Aditya Birla Sun Life Gilt Fund - Regular Plan - GROWTH");
  });
});
