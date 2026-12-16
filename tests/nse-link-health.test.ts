/**
 * NSE part 3: linking existing client codes by PAN, the health check's
 * verdicts, the reminder wording and the NSE automation recipes. Pure only.
 */
import { describe, expect, it } from "vitest";
import { candidateFromRow, classifyCandidate, mayLink, resumeFrom, scanWindows } from "@/lib/nse/ucc-link-core";
import { healthOk, judgeReport, testPan, uatTestRegistration } from "@/lib/nse/health-core";
import { fatcaPayload, uccPayload, validateUcc } from "@/lib/nse/ucc";
import { describeOrder } from "@/lib/nse/events-core";
import { NSE_RECIPES } from "@/lib/recipes/nse_orders";
import { ALL_RECIPES } from "@/lib/recipes";
import { validateGraph } from "@/lib/workflow/schema";

const PAN = "ABCDE1234F";

describe("matching an NSE client code to a CRM client", () => {
  it("a code already on a client is linked", () => {
    expect(classifyCandidate({ clientCode: "C1", pan: PAN }, { id: "i1", name: "A" }, []).kind).toBe("linked");
  });
  it("one client with the PAN and no code is an exact match", () => {
    const m = classifyCandidate({ clientCode: "C1", pan: PAN }, null, [{ id: "i1", name: "A", code: null }]);
    expect(m).toEqual({ kind: "exact", investorId: "i1", name: "A" });
    expect(mayLink(m, "i1")).toBe(true);
    expect(mayLink(m, "i2")).toBe(false);
  });
  it("a client already using another code is left for a person", () => {
    const m = classifyCandidate({ clientCode: "C2", pan: PAN }, null, [{ id: "i1", name: "A", code: "C1" }]);
    expect(m.kind).toBe("other_code");
  });
  it("several clients with the PAN — a person picks one of them", () => {
    const m = classifyCandidate({ clientCode: "C1", pan: PAN }, null, [
      { id: "i1", name: "A", code: null },
      { id: "i2", name: "A (dup)", code: null },
    ]);
    expect(m.kind).toBe("ambiguous");
    expect(mayLink(m, "i2")).toBe(true);
    expect(mayLink(m, "i3")).toBe(false);
  });
  it("never matches without a valid PAN, and never on a name", () => {
    expect(classifyCandidate({ clientCode: "C1", pan: null }, null, [{ id: "i1", name: "A", code: null }]).kind).toBe("none");
    expect(classifyCandidate({ clientCode: "C1", pan: "NOPAN:1" }, null, [{ id: "i1", name: "A", code: null }]).kind).toBe("none");
    expect(mayLink({ kind: "none" }, "i1")).toBe(false);
  });
});

describe("reading NSE's client list a week at a time", () => {
  it("seven-day windows, the last one stopping at today", () => {
    expect(scanWindows("2026-12-01", "2026-12-16", 10)).toEqual([
      { from: "2026-12-01", to: "2026-12-07" },
      { from: "2026-12-08", to: "2026-12-14" },
      { from: "2026-12-15", to: "2026-12-16" },
    ]);
  });
  it("at most `max` windows a step, none past today", () => {
    expect(scanWindows("2020-01-01", "2026-12-16", 3)).toHaveLength(3);
    expect(scanWindows("2026-12-17", "2026-12-16", 3)).toEqual([]);
  });
  it("a finished scan re-reads the last week next time", () => {
    expect(resumeFrom("2018-01-01", "2026-12-16")).toBe("2026-12-10");
    expect(resumeFrom("2026-12-14", "2026-12-16")).toBe("2026-12-14");
  });
  it("keeps name, PAN and holding — never a bank account", () => {
    const c = candidateFromRow({
      client_code: "109780",
      primary_holder_first_name: "PARIXIT",
      primary_holder_last_name: "PATEL",
      primary_holder_pan: "dhqpk6568f",
      tax_status: "INDIVIDUAL",
      holding_nature: "JOINT",
      account_no_1: "7857867862",
    });
    expect(c).toEqual({ clientCode: "109780", pan: "DHQPK6568F", name: "PARIXIT PATEL", taxStatus: "INDIVIDUAL", holding: "JOINT", clientType: null });
    expect(JSON.stringify(c)).not.toContain("7857867862");
    expect(candidateFromRow({ client_code: "" })).toBeNull();
  });
});

describe("health check verdicts", () => {
  const ok = (body: unknown) => ({ ok: true as const, status: 200, body, text: "" });
  it("a refused login fails, an empty report passes, an NSE error warns", () => {
    expect(judgeReport({ ok: false, kind: "auth", message: "403" }).status).toBe("fail");
    expect(judgeReport(ok({ response_status: "S", report_data: [] })).status).toBe("pass");
    expect(judgeReport(ok({ response_status: "F", error_remark: "No record found" })).status).toBe("pass");
    expect(judgeReport(ok({ response_status: "F", error_remark: "Invalid from_date" })).status).toBe("warn");
  });
  it("healthy only when nothing failed or needs a look", () => {
    expect(healthOk([{ key: "a", label: "", status: "pass", detail: "" }, { key: "b", label: "", status: "skip", detail: "" }])).toBe(true);
    expect(healthOk([{ key: "a", label: "", status: "warn", detail: "" }])).toBe(false);
  });
});

describe("NSE reminders and recipes", () => {
  it("describes an order the way the email reads it", () => {
    expect(describeOrder({ kind: "xsip", amount: "5000", scheme_name: "HDFC Flexi Cap" })).toBe("SIP of ₹5,000 in HDFC Flexi Cap");
    expect(describeOrder({ kind: "redemption", amount: null, schemeName: "X" })).toBe("redemption in X");
  });
  it("six recipes, each a valid graph on an NSE event, all in the library", () => {
    expect(NSE_RECIPES).toHaveLength(6);
    for (const r of NSE_RECIPES) {
      const v = validateGraph(r.graph);
      expect(v.issues.filter((i) => (i as { severity?: string }).severity !== "warning"), r.key).toEqual([]);
      const trigger = r.graph.nodes.find((x: { type: string }) => x.type === "trigger");
      expect(String(trigger.config.kind)).toMatch(/^nse\./);
      expect(ALL_RECIPES.some((x) => x.key === r.key)).toBe(true);
      // Auto tasks are off firm-wide: an NSE recipe must not depend on one.
      expect(r.graph.nodes.some((x: { type: string }) => x.type === "create_task")).toBe(false);
    }
  });
});

describe("the UAT test registration", () => {
  it("is a made-up individual that passes the CRM's own checks", () => {
    const f = uatTestRegistration();
    expect(validateUcc(f, "2026-12-16")).toEqual([]);
    expect(f.clientCode).toMatch(/^AH\d{8}$/);
    expect(f.primary.pan).toMatch(/^[A-Z]{3}P[A-Z]\d{4}[A-Z]$/);
    const rec = uccPayload(f).reg_details[0] as Record<string, string>;
    expect(rec.client_code).toBe(f.clientCode);
    expect(rec.tax_status).toBe("01");
    expect(rec.nomination_opt).toBe("Y");
    expect(rec.account_no_1).toMatch(/^\d{14}$/);
    expect((fatcaPayload(f, "X").reg_details[0] as Record<string, string>).pan_rp).toBe(f.primary.pan);
  });
  it("uses a PAN the owner typed", () => {
    expect(uatTestRegistration({ pan: "abcpd1234k" }).primary.pan).toBe("ABCPD1234K");
  });
  it("makes PAN-shaped values", () => {
    for (let i = 0; i < 50; i++) expect(testPan()).toMatch(/^[A-Z]{3}P[A-Z]\d{4}[A-Z]$/);
  });
});
