import { describe, expect, it } from "vitest";
import { asksForFeedback } from "@/lib/activities/visit-feedback";
import { runComplianceChecks } from "@/lib/comms/compliance";
import { renderTemplateText } from "@/lib/comms/tokens";
import { renderEmailText } from "@/lib/email-designer/render";
import { STARTER_TEMPLATES } from "@/lib/email-designer/starters";

describe("which logged entries ask the client for feedback", () => {
  const call = { subjectType: "investor", kind: "call", status: "answered" };

  it("a call or visit with a client", () => {
    expect(asksForFeedback(call)).toBe(true);
    expect(asksForFeedback({ ...call, kind: "visit", status: "completed" })).toBe(true);
    expect(asksForFeedback({ ...call, status: null })).toBe(true);
  });

  it("not one that reached nobody, a note or a message, or a lead", () => {
    for (const status of ["no_answer", "busy", "failed", "left_voicemail", "no_show"]) expect(asksForFeedback({ ...call, status })).toBe(false);
    expect(asksForFeedback({ ...call, kind: "note" })).toBe(false);
    expect(asksForFeedback({ ...call, kind: "whatsapp" })).toBe(false);
    expect(asksForFeedback({ ...call, subjectType: "lead" })).toBe(false);
  });
});

describe("the feedback email itself", () => {
  it("carries the client's link and is not blocked by the compliance gate", () => {
    const starter = STARTER_TEMPLATES.find((t) => t.key === "feedback_nps")!;
    const tokens = { "investor.name": "Asha Patel", "investor.first_name": "Asha", "investor.rm_name": "Ravi", "link.feedback": "https://x.in/f/abc" };
    const body = starter.body as unknown as Parameters<typeof renderEmailText>[0];
    const text = renderTemplateText(renderEmailText(body, { variables: { link: { feedback: tokens["link.feedback"] } } }), tokens);
    expect(text).toContain("https://x.in/f/abc");
    const gate = runComplianceChecks({
      channel: "email", category: "utility", text, subject: renderTemplateText(starter.body.subject ?? "", tokens),
      tenant: { legalName: "Shah", arn: "ARN-1" }, hasMarketingConsent: true,
    } as Parameters<typeof runComplianceChecks>[0]);
    expect(gate.findings.filter((f) => f.severity === "block")).toEqual([]);
  });
});
