import { describe, it, expect, vi } from "vitest";

// The .tsx renderer is not transformed by the test runner; its output is stubbed.
vi.mock("@/lib/comms/email_renderer", () => ({
  renderEmailTemplate: (body: any, tokens: Record<string, string>) =>
    `<h1>${body.blocks[0].title}</h1><p>${body.blocks[1].content.replace(/\{\{\s*([^}\s]+)\s*\}\}/g, (_: string, k: string) => tokens[k] ?? "")}</p><a href="{{unsubscribe_url}}">u</a>`,
}));
import { isLegacyBody, legacyPreviewTokens, renderLegacyPreviewHtml } from "@/lib/email-designer/legacy-preview";
import { STARTER_TEMPLATES } from "@/lib/templates/starters";

const brand = {
  legalName: "Ahpal Financial Services LLP", displayName: "Ahpal", arn: "ARN-320014", principalEuin: null,
  address: "Malad, Mumbai", websiteUrl: null, brandColor: null, logoUrl: null,
};

describe("preview of a template in the older block format", () => {
  const starter = (STARTER_TEMPLATES as Array<{ key: string; body: any }>).find((s) => s.key === "premium_renewal")!;

  it("recognises the older format, not a designer body", () => {
    expect(isLegacyBody(starter.body)).toBe(true);
    expect(isLegacyBody({ mode: "designer", blocks: [] })).toBe(false);
    expect(isLegacyBody({ mode: "html", html: "<p>x</p>" })).toBe(false);
    expect(isLegacyBody(null)).toBe(false);
  });

  it("fills the firm's tokens and a sample for the rest", () => {
    const t = legacyPreviewTokens(starter.body, brand);
    expect(t.tenant_display_name).toBe("Ahpal");
    expect(t.client_name).toBe("Rajesh Kumar");
    expect(t.next_premium_due_date).toMatch(/2027/);
    expect(t.policy_number).toBe("POL-123456");
  });

  it("draws the title and the message, not an empty mail", async () => {
    const { html } = await renderLegacyPreviewHtml(starter.body, brand, "#preview");
    expect(html).toContain("Premium due soon");
    expect(html).toContain("Hi Rajesh Kumar");
    expect(html).toContain("POL-123456");
    expect(html).toContain('href="#preview"');
    expect(html).not.toContain("{{");
  });
});
