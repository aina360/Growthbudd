/**
 * Sending the firm's own suitability note to a client with no portfolio value:
 * what the popup accepts, and that what is typed fills the ORIGINAL template.
 */
import { describe, expect, it } from "vitest";
import {
  EQUITY_FIELD,
  OMIT_EQUITY_FIELD,
  SCHEME_LIST_FIELD,
  SuitabilityDetails,
  equityShare,
  quotesEquityExposure,
  suitabilityEmailVariables,
  withoutEquityRows,
} from "@/lib/comms/suitability-email";
import { STARTER_TEMPLATES } from "@/lib/email-designer/starters";
import { renderEmailHtml, renderEmailText } from "@/lib/email-designer/render";

const details = {
  schemes: [
    { name: "HDFC Flexi Cap Fund", type: "sip", amount: "5000", date: "2026-12-03" },
    { name: "ICICI Prudential <Bluechip> Fund", type: "", amount: "", date: "", category: "" },
  ],
};
details.schemes[0] = { ...details.schemes[0], ...{ category: "Equity Scheme - Flexi Cap Fund" } };
const counted = {
  schemes: [
    { name: "HDFC Small Cap Fund", amount: "60000", category: "Equity Scheme - Small Cap Fund" },
    { name: "HDFC Liquid Fund", amount: "40000", category: "Debt Scheme - Liquid Fund" },
  ],
};

const original = STARTER_TEMPLATES.find((s) => s.key === "suitability_review")!;

function context(d: unknown = details) {
  const flat: Record<string, string> = {
    "investor.name": "Kritika Sharma",
    "risk.category": "Moderate",
    "risk.profiled_on": "01 Dec 2026",
    "suitability.band": "20-60%",
    ...suitabilityEmailVariables(SuitabilityDetails.parse(d), "01 Dec 2026"),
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
  it("needs a scheme name and nothing else", () => {
    expect(SuitabilityDetails.safeParse(details).success).toBe(true);
    expect(SuitabilityDetails.safeParse({ schemes: [{ name: "A fund typed by hand" }] }).success).toBe(true);
    expect(SuitabilityDetails.safeParse({ schemes: [] }).success).toBe(false);
    expect(SuitabilityDetails.safeParse({ schemes: [{ name: " " }] }).success).toBe(false);
  });

  it("writes one line per scheme with only what was given", () => {
    const v = suitabilityEmailVariables(SuitabilityDetails.parse(details), null);
    expect(v[SCHEME_LIST_FIELD].split("\n")).toEqual([
      "HDFC Flexi Cap Fund · SIP of ₹5,000 · dated 03 Dec 2026",
      "ICICI Prudential <Bluechip> Fund",
    ]);
    expect(v["risk.profiled_on"]).toBe("—");
    expect(suitabilityEmailVariables(SuitabilityDetails.parse(details), "01 Dec 2026")["risk.profiled_on"]).toBeUndefined();
  });
});

describe("the equity share, worked out and never typed", () => {
  it("counts equity whole, hybrid half and debt not at all", () => {
    expect(equityShare(counted.schemes)).toEqual({ pct: 60 });
    expect(equityShare([{ name: "H", amount: 100, category: "Hybrid Scheme - Balanced Advantage" }])).toEqual({ pct: 50 });
    expect(equityShare([{ name: "L", amount: 100, category: "Debt Scheme - Liquid Fund" }])).toEqual({ pct: 0 });
  });

  it("states no figure when any scheme cannot be counted", () => {
    const equity = counted.schemes[0];
    for (const other of [
      { name: "Typed by hand", amount: 100 },
      { name: "No amount", category: "Equity Scheme - Large Cap Fund" },
      { name: "Gold fund of funds", amount: 100, category: "Other Scheme - FoF Domestic" },
    ]) {
      expect(equityShare([equity, other]).pct).toBeNull();
    }
  });

  it("sends the figure, or asks for its row to be left out", () => {
    const known = suitabilityEmailVariables(SuitabilityDetails.parse(counted), null);
    expect(known[EQUITY_FIELD]).toBe("60");
    expect(known[OMIT_EQUITY_FIELD]).toBeUndefined();
    const unknown = suitabilityEmailVariables(SuitabilityDetails.parse(details), null);
    expect(unknown[EQUITY_FIELD]).toBeUndefined();
    expect(unknown[OMIT_EQUITY_FIELD]).toBe("yes");
  });
});

describe("the original note", () => {
  it("is the one that asks, and is filled from the schemes", () => {
    expect(quotesEquityExposure(original.body)).toBe(true);
    const text = renderEmailText(original.body as any, context(counted));
    for (const part of ["Kritika Sharma", "Moderate", "Equity exposure today: 60%", "20-60%", "HDFC Small Cap Fund", "some holdings sit outside"]) {
      expect(text).toContain(part);
    }
    expect(text).not.toContain("{{suitability");
  });

  it("goes without the equity row when there is no figure, and is otherwise the same", () => {
    const body = withoutEquityRows(original.body)!;
    const text = renderEmailText(body as any, context());
    expect(text).not.toContain("Equity exposure today");
    for (const part of ["Your risk category: Moderate", "Usual range for this profile: 20-60%", "Profiled on", "some holdings sit outside"]) {
      expect(text).toContain(part);
    }
    // The stored template is untouched.
    expect(quotesEquityExposure(original.body)).toBe(true);
  });

  it("cannot leave the figure out of a sentence", () => {
    expect(withoutEquityRows({ blocks: [{ type: "text", html: "You hold {{suitability.equity_pct}}% equity." }] })).toBeNull();
    expect(withoutEquityRows({ mode: "html", html: "{{suitability.equity_pct}}" })).toBeNull();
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
