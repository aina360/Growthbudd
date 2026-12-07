/**
 * Sending the firm's own suitability note to a client with no portfolio value:
 * what the popup accepts, and that what is typed fills the ORIGINAL template.
 */
import { describe, expect, it } from "vitest";
import {
  EQUITY_FIELD,
  SCHEME_LIST_FIELD,
  SuitabilityDetails,
  quotesEquityExposure,
  suitabilityEmailVariables,
} from "@/lib/comms/suitability-email";
import { STARTER_TEMPLATES } from "@/lib/email-designer/starters";
import { renderEmailHtml, renderEmailText } from "@/lib/email-designer/render";

const details = {
  schemes: [
    { name: "HDFC Flexi Cap Fund", type: "sip", amount: "5000", date: "2026-12-03" },
    { name: "ICICI Prudential <Bluechip> Fund", type: "", amount: "", date: "" },
  ],
  equityPct: "72",
};

const original = STARTER_TEMPLATES.find((s) => s.key === "suitability_review")!;

function context() {
  const flat: Record<string, string> = {
    "investor.name": "Kritika Sharma",
    "risk.category": "Moderate",
    "risk.profiled_on": "01 Dec 2026",
    "suitability.band": "20-60%",
    ...suitabilityEmailVariables(SuitabilityDetails.parse(details), "01 Dec 2026"),
  };
  const variables: Record<string, any> = {};
  for (const [k, v] of Object.entries(flat)) {
    const [ns, rest] = [k.slice(0, k.indexOf(".")), k.slice(k.indexOf(".") + 1)];
    variables[k] = v;
    (variables[ns] ??= {})[rest] = v;
  }
  return { variables, tenant: { legalName: "Demo Wealth", arn: "ARN-123456" } };
}

describe("what the popup accepts", () => {
  it("needs a scheme name and an equity share between 0 and 100", () => {
    expect(SuitabilityDetails.safeParse(details).success).toBe(true);
    expect(SuitabilityDetails.safeParse({ ...details, schemes: [] }).success).toBe(false);
    expect(SuitabilityDetails.safeParse({ ...details, schemes: [{ name: " " }] }).success).toBe(false);
    expect(SuitabilityDetails.safeParse({ ...details, equityPct: "" }).error?.issues[0].message).toBe("Enter the equity exposure.");
    expect(SuitabilityDetails.safeParse({ ...details, equityPct: "140" }).success).toBe(false);
    expect(SuitabilityDetails.safeParse({ ...details, equityPct: "0" }).success).toBe(true);
  });

  it("writes one line per scheme with only what was given", () => {
    const v = suitabilityEmailVariables(SuitabilityDetails.parse(details), null);
    expect(v[SCHEME_LIST_FIELD].split("\n")).toEqual([
      "HDFC Flexi Cap Fund · SIP of ₹5,000 · dated 03 Dec 2026",
      "ICICI Prudential <Bluechip> Fund",
    ]);
    expect(v[EQUITY_FIELD]).toBe("72");
    expect(v["risk.profiled_on"]).toBe("—");
    expect(suitabilityEmailVariables(SuitabilityDetails.parse(details), "01 Dec 2026")["risk.profiled_on"]).toBeUndefined();
  });
});

describe("the original note", () => {
  it("is the one that asks, and is filled by what was typed", () => {
    expect(quotesEquityExposure(original.body)).toBe(true);
    const text = renderEmailText(original.body as any, context());
    for (const part of ["Kritika Sharma", "Moderate", "72%", "20-60%", "HDFC Flexi Cap Fund", "some holdings sit outside"]) {
      expect(text).toContain(part);
    }
    expect(text).not.toContain("{{suitability");
  });

  it("escapes what was typed", () => {
    const html = renderEmailHtml(original.body as any, context());
    expect(html).toContain("&lt;Bluechip&gt;");
    expect(html).not.toContain("<Bluechip>");
  });

  it("no second suitability template is offered", () => {
    expect(STARTER_TEMPLATES.filter((s) => quotesEquityExposure(s.body)).map((s) => s.key)).toEqual(["suitability_review"]);
    expect(STARTER_TEMPLATES.some((s) => s.key === "suitability_new_investment")).toBe(false);
  });
});
