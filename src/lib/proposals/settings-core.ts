/**
 * The firm's proposal rules — PURE, browser-safe (the builder reads them).
 * Stored in dashboard_settings.settings.proposalSettings (lib/proposals/settings.ts),
 * edited at Settings → Proposals.
 *
 *  - returnCaps: the highest "expected return" an RM may assume on a mutual
 *    fund line, by asset class. An illustration the firm cannot defend is a
 *    mis-selling complaint waiting to happen; the cap is checked on save.
 *  - rejectNeedsReason: a scheme the firm's own review rated Reject (Scheme
 *    Master → Evaluate) may still be recommended, but only with a reason.
 *  - acceptOtp: the client confirms acceptance with a code sent to their email.
 *  - modelPortfolios: firm-approved baskets the builder fills in one click.
 */

import { z } from "zod";
import { classifyAssetClass } from "@/lib/business/asset-class";

export const PROPOSAL_SETTINGS_KEY = "proposalSettings";

const pct = z.coerce.number().min(0).max(30);

export const ModelLineSchema = z.object({
  schemeName: z.string().min(1).max(200),
  schemeCode: z.string().max(40).optional(),
  amcName: z.string().max(120).optional(),
  category: z.string().max(60).optional(),
  weightPct: z.coerce.number().min(1).max(100),
});
export const ModelPortfolioSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().min(1).max(80),
  /** conservative / moderate / aggressive / very_aggressive — or "" for any. */
  profile: z.string().max(40).default(""),
  lines: z.array(ModelLineSchema).min(1).max(15),
});
export type ModelPortfolio = z.infer<typeof ModelPortfolioSchema>;

export const ProposalSettingsSchema = z.object({
  returnCaps: z
    .object({
      enabled: z.boolean().default(true),
      equity: pct.default(12),
      hybrid: pct.default(10),
      debt: pct.default(7.5),
      gold: pct.default(8),
      other: pct.default(8),
    })
    .default({}),
  rejectNeedsReason: z.boolean().default(true),
  acceptOtp: z.boolean().default(false),
  modelPortfolios: z
    .array(ModelPortfolioSchema)
    .max(30)
    .default([])
    .refine((ps) => ps.every((p) => Math.abs(p.lines.reduce((s, l) => s + l.weightPct, 0) - 100) < 0.01), {
      message: "Each model portfolio's weights must add up to 100%.",
    }),
});
export type ProposalSettings = z.infer<typeof ProposalSettingsSchema>;
export const DEFAULT_PROPOSAL_SETTINGS: ProposalSettings = ProposalSettingsSchema.parse({});

export type CapClass = "equity" | "hybrid" | "debt" | "gold" | "other";
export const CAP_LABELS: Record<CapClass, string> = {
  equity: "Equity",
  hybrid: "Hybrid",
  debt: "Debt & liquid",
  gold: "Gold & commodities",
  other: "Other",
};

/** The cap class of a scheme, from its category (and name, as a fallback). */
export function capClass(category?: string | null, schemeName?: string | null): CapClass {
  const c = classifyAssetClass(category, schemeName);
  return c === "liquid" ? "debt" : c;
}

/** The firm's cap for this line, or null when caps are off. */
export function returnCapFor(
  s: ProposalSettings | null | undefined,
  line: { category?: string | null; schemeName?: string | null }
): { cap: number; cls: CapClass } | null {
  if (!s?.returnCaps?.enabled) return null;
  const cls = capClass(line.category, line.schemeName);
  return { cap: Number(s.returnCaps[cls]), cls };
}

/** Every MF line whose assumed return is above the firm's cap, as sentences. */
export function returnCapErrors(s: ProposalSettings | null | undefined, products: unknown[]): string[] {
  const out: string[] = [];
  (products ?? []).forEach((raw, i) => {
    const it = raw as { kind?: string; expectedReturn?: number; category?: string; schemeName?: string };
    if (it?.kind !== "mf" || it.expectedReturn == null) return;
    const c = returnCapFor(s, it);
    if (c && Number(it.expectedReturn) > c.cap + 1e-9) {
      out.push(
        `Line ${i + 1} (${it.schemeName || "scheme"}): an expected return of ${it.expectedReturn}% is above the firm's ${c.cap}% for ${CAP_LABELS[c.cls].toLowerCase()} funds.`
      );
    }
  });
  return out;
}
