/** Insurance leads (flag insuranceLeads, migration 0463): products, the short status, the follow-up bell. */
import { describe, expect, it } from "vitest";
import {
  CLOSED_STAGES, followUpBell, insuranceLeadStatus, JUNK_REASON, LEAD_PRODUCTS, LEAD_STATUSES, lineOfLeadProduct, MOVABLE_STAGES,
  POLICY_NATURES, productAndNature, readNature, readProduct, statusProblem,
} from "@/lib/insurance/leads/core";
import { indiaNow } from "@/lib/insurance/leads/scan";
import { leadExtraColumns } from "@/lib/leads/table-columns";

describe("insurance leads", () => {
  it("offers 20 products, each on one line, and four natures", () => {
    expect(LEAD_PRODUCTS).toHaveLength(20);
    expect(new Set(LEAD_PRODUCTS).size).toBe(20);
    expect(LEAD_PRODUCTS.filter((p) => lineOfLeadProduct(p) === "personal")).toHaveLength(8);
    expect(lineOfLeadProduct("Motor")).toBe("commercial");
    expect(lineOfLeadProduct(null)).toBeNull();
    expect([...POLICY_NATURES]).toEqual(["New", "Renewal", "Rollover", "Endorsement"]);
  });

  it("reads the status from the stage, and junk from its reason", () => {
    const at = (stage: string, lostReason: string | null = null) => insuranceLeadStatus({ insuranceProduct: "Health", stage, lostReason })?.key;
    expect(["new", "call_done", "contact_in_future", "meeting_scheduled", "proposal_sent", "won_lead"].map((s) => at(s)))
      .toEqual(["new", "contacted", "follow_up", "qualified", "proposal_sent", "converted"]);
    expect(at("not_qualified", "Premium too high")).toBe("lost");
    expect(at("not_qualified", JUNK_REASON)).toBe("junk");
    expect(at("documents_pending")).toBeUndefined();
    const all = LEAD_STATUSES.flatMap((s) => s.reads);
    expect(new Set(all).size).toBe(all.length);
    for (const s of LEAD_STATUSES) expect(all).toContain(s.stage);
  });

  it("is won only through its client, and lost only with a reason", () => {
    expect(MOVABLE_STAGES).not.toContain("won_lead");
    expect(MOVABLE_STAGES).not.toContain("kyc_validated");
    expect(CLOSED_STAGES).toEqual(expect.arrayContaining(["won_lead", "not_qualified"]));
    expect(statusProblem("converted", null)).toBeTruthy();
    expect(statusProblem("lost", " ")).toBeTruthy();
    expect(statusProblem("lost", "Not reachable")).toBeNull();
    expect(statusProblem("junk", null)).toBeNull();
  });

  it("reads a spreadsheet's spelling", () => {
    expect(readProduct("life/term")).toBe("Life / Term");
    expect(readProduct("SUPER TOP-UP")).toBe("Super Top Up");
    expect(readProduct("Mutual fund")).toBeNull();
    expect(readNature("renewal")).toBe("Renewal");
    expect(productAndNature({ insuranceProduct: "Health", policyNature: "Renewal" })).toBe("Health · Renewal");
  });

  it("rings for today and up to 14 days late, never early", () => {
    const at = (due: string) => followUpBell({ name: "A", product: "Motor", due }, "2026-12-31");
    expect(at("2026-12-31")).toEqual({ title: "Lead follow-up today", body: "A · Motor", severity: "info" });
    expect(at("2026-12-17")).toEqual({ title: "Lead follow-up overdue", body: "A · Motor · was due 17-12-2026", severity: "warning" });
    expect(at("2026-12-16")).toBeNull();
    expect(at("2027-01-01")).toBeNull();
    expect(indiaNow(new Date("2026-12-30T20:00:00Z"))).toEqual({ today: "2026-12-31", hour: 1 });
  });

  it("adds its columns only for a firm with the switch", () => {
    const keys = (on: boolean) => leadExtraColumns([], on).map((c) => c.key);
    expect(keys(false)).not.toContain("insuranceProduct");
    expect(keys(true)).toEqual(expect.arrayContaining(["insuranceProduct", "policyNature", "companyName"]));
  });
});
