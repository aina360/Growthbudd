/**
 * Preview / test mail for a template saved in the OLDER block format
 * ({ subject, blocks: [{ type: "header", title }, { type: "text", content }] },
 * no `mode`). The vendor starters behind the Automations rules are saved this
 * way, and the real send draws them with the legacy renderer
 * (`renderEmailTemplate` in lib/comms/email_renderer.tsx). The designer's
 * preview / test-send routes only know designer blocks, so they showed such a
 * template as an empty mail between the logo and the footer. These helpers let
 * both routes draw the SAME mail the send does.
 *
 * Pure apart from the lazy renderer import, so it is unit-testable.
 */

import type { PreviewBrand } from "./preview-context";

/** A body the designer cannot draw: no `mode`, but a legacy block list. */
export function isLegacyBody(body: unknown): boolean {
  const b = body as { mode?: unknown; blocks?: unknown } | null | undefined;
  if (!b || typeof b !== "object") return false;
  return b.mode !== "designer" && b.mode !== "html" && Array.isArray(b.blocks);
}

/** Every `{{token}}` a legacy body (subject, blocks, fallback) mentions. */
export function legacyTokenNames(body: unknown): string[] {
  const text = JSON.stringify(body ?? {});
  const found = new Set<string>();
  for (const m of text.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g)) found.add(m[1]);
  return [...found];
}

const SAMPLES: Record<string, string> = {
  client_name: "Rajesh Kumar",
  name: "Rajesh Kumar",
  first_name: "Rajesh",
  investor_name: "Rajesh Kumar",
  policy_number: "POL-123456",
  policy_name: "Health Shield Plus",
  insurer: "Sample Insurer",
  rm_name: "Your relationship manager",
};

/** A sample for a token the firm's data does not supply in a preview. */
function sampleFor(key: string): string {
  if (SAMPLES[key]) return SAMPLES[key];
  if (/date|due|expiry|maturity/.test(key)) return "15 Jan 2027";
  if (/amount|premium|sum|value/.test(key)) return "₹10,000";
  return `[${key}]`;
}

/** The flat tokens the real send fills from the firm, plus samples for the rest. */
export function legacyPreviewTokens(body: unknown, brand: PreviewBrand): Record<string, string> {
  const tokens: Record<string, string> = {
    tenant_display_name: brand.displayName ?? brand.legalName ?? "",
    tenant_name: brand.legalName ?? brand.displayName ?? "",
    arn_name: brand.legalName ?? brand.displayName ?? "",
    tenant_arn: brand.arn ?? "",
    arn_no: brand.arn ?? "",
    euin: brand.principalEuin ?? "",
    firm_address: brand.address ?? "",
    firm_website: brand.websiteUrl ?? "",
    tenant_logo_url: brand.logoUrl ?? "",
  };
  for (const name of legacyTokenNames(body)) {
    if (!(name in tokens) || tokens[name] === "") tokens[name] = tokens[name] || sampleFor(name);
  }
  return tokens;
}

/** The HTML the real send would produce for this body, with sample values. */
export async function renderLegacyPreviewHtml(
  body: unknown,
  brand: PreviewBrand,
  unsubscribeUrl: string
): Promise<{ html: string; tokens: Record<string, string> }> {
  const tokens = legacyPreviewTokens(body, brand);
  // The .tsx renderer is loaded only on this path (as the mail adapter does).
  const { renderEmailTemplate } = await import("@/lib/comms/email_renderer");
  const html = (await renderEmailTemplate(body as never, tokens)).split("{{unsubscribe_url}}").join(unsubscribeUrl);
  return { html, tokens };
}
