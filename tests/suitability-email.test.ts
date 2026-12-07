/**
 * The suitability note typed by hand, for a client whose portfolio has no value
 * in the CRM yet: what the popup accepts, what the email then says, and which
 * templates make the send dialog ask.
 */
import { describe, expect, it } from "vitest";
import {
  MANUAL_SUITABILITY_TEMPLATE,
  SCHEMES_FIELD,
  SuitabilityDetails,
  suitabilityEmailVariables,
  suitabilityTemplateKind,
} from "@/lib/comms/suitability-email";
import { STARTER_TEMPLATES } from "@/lib/email-designer/starters";
import { renderEmailHtml, renderEmailText } from "@/lib/email-designer/render";
import { runComplianceChecks } from "@/lib/comms/compliance";

const details = {
  schemes: [
    { name: "HDFC Flexi Cap Fund", type: "sip", amount: "5000", date: "2026-12-03" },
    { name: "ICICI Prudential <Bluechip> Fund", type: "lumpsum", amount: 125000, date: "" },
  ],
  fit: "above",
  reason: "For the retirement goal, fifteen years away.",
};

const starter = STARTER_TEMPLATES.find((s) => s.key === MANUAL_SUITABILITY_TEMPLATE)!;

function context() {
  const flat: Record<string, string> = {
    "investor.name": "Kritika Sharma",
    "risk.category": "Moderate",
    ...suitabilityEmailVariables(SuitabilityDetails.parse(details)),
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
  it("needs a scheme, an amount, the fit and a reason", () => {
    expect(SuitabilityDetails.safeParse(details).success).toBe(true);
    expect(SuitabilityDetails.safeParse({ ...details, schemes: [] }).success).toBe(false);
    expect(SuitabilityDetails.safeParse({ ...details, schemes: [{ name: " ", type: "sip", amount: 100 }] }).success).toBe(false);
    expect(SuitabilityDetails.safeParse({ ...details, schemes: [{ name: "A fund", type: "sip", amount: "" }] }).success).toBe(false);
    expect(SuitabilityDetails.safeParse({ ...details, fit: "" }).error?.issues[0].message).toBe("Say how it sits with their risk profile.");
    expect(SuitabilityDetails.safeParse({ ...details, reason: "   " }).success).toBe(false);
  });

  it("writes one line per scheme, and no date where none was given", () => {
    const lines = suitabilityEmailVariables(SuitabilityDetails.parse(details))[SCHEMES_FIELD].split("\n");
    expect(lines).toEqual([
      "HDFC Flexi Cap Fund · SIP of ₹5,000 per instalment · dated 03 Dec 2026",
      "ICICI Prudential <Bluechip> Fund · Lumpsum of ₹1,25,000",
    ]);
  });
});

describe("the email", () => {
  it("says what was typed, with the client's profile, and states no equity share", () => {
    const text = renderEmailText(starter.body as any, context());
    for (const part of ["Kritika Sharma", "Moderate", "HDFC Flexi Cap Fund", "₹1,25,000", "more risk than your profile", "fifteen years away"]) {
      expect(text).toContain(part);
    }
    expect(text).not.toContain("{{investment");
    expect(JSON.stringify(starter.body)).not.toContain("suitability.");
    // A blank transaction field would be filled from some other record.
    expect(JSON.stringify(starter.body)).not.toContain("{{transaction.");
  });

  it("escapes what was typed", () => {
    const html = renderEmailHtml(starter.body as any, context());
    expect(html).toContain("&lt;Bluechip&gt;");
    expect(html).not.toContain("<Bluechip>");
  });

  it("passes the compliance gate", () => {
    const text = renderEmailText(starter.body as any, context());
    const r = runComplianceChecks({ channel: "email", category: starter.category, tenant: { legalName: "Demo Wealth", arn: "ARN-123456" }, text } as any);
    expect(r.findings.filter((f) => f.severity === "block")).toEqual([]);
  });
});

describe("which templates make the dialog ask", () => {
  it("the hand-written note always, the portfolio note when there is no value, nothing else", () => {
    expect(suitabilityTemplateKind(starter.body)).toBe("manual");
    expect(suitabilityTemplateKind(STARTER_TEMPLATES.find((s) => s.key === "suitability_review")!.body)).toBe("quotes_exposure");
    const others = STARTER_TEMPLATES.filter((s) => !["suitability_review", MANUAL_SUITABILITY_TEMPLATE].includes(s.key));
    expect(others.filter((s) => suitabilityTemplateKind(s.body) === "manual")).toEqual([]);
    expect(suitabilityTemplateKind(null)).toBeNull();
  });
});
