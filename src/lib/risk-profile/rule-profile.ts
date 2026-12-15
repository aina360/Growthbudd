/**
 * Which suitability rule a client's risk band follows.
 *
 * A firm edits its own risk bands (Settings → Risk profile): any number from 2
 * to 8, with any ids and labels. The scheme-risk check
 * (lib/proposal/risk-alignment.ts) has one rule per canonical profile —
 * conservative, moderate, aggressive, very_aggressive — so each band of the
 * firm's ladder is mapped to one of them:
 *
 *   - a band whose id IS a canonical profile keeps it (what the settings page
 *     promises), whatever its position;
 *   - any other band takes the rule for its place on the ladder, lowest to
 *     highest, so a firm that adds "Moderately conservative" or renames its
 *     top band still gets warnings that follow its own categories.
 *
 * The client's band is the one their score falls in on the firm's CURRENT
 * ladder (the stored category collapses any custom band to "moderate"); with no
 * score it is the band with their category's id.
 *
 * Pure: the snapshot loads the template and the client and calls this.
 */

export type RuleProfile = "conservative" | "moderate" | "aggressive" | "very_aggressive";

export const RULE_PROFILES: readonly RuleProfile[] = ["conservative", "moderate", "aggressive", "very_aggressive"];

export type LadderBand = { id: string; label?: string; minScore: number; maxScore: number };

const isRuleProfile = (s: string): s is RuleProfile => (RULE_PROFILES as readonly string[]).includes(s);

/** The rule for the band at `index` of a ladder of `count` bands (lowest first). */
export function ruleForPosition(index: number, count: number): RuleProfile {
  if (count <= 1) return "moderate";
  const t = index / (count - 1);
  if (t < 0.25) return "conservative";
  if (t < 0.6) return "moderate";
  if (t < 0.9) return "aggressive";
  // Only a ladder with room for four steps has a "very aggressive" top.
  return count >= 4 ? "very_aggressive" : "aggressive";
}

export type ClientBand = { band: LadderBand | null; rule: RuleProfile | null };

/** The client's band on the firm's ladder, and the rule it follows. */
export function clientBand(
  bands: LadderBand[] | null | undefined,
  client: { category?: string | null; score?: number | null },
): ClientBand {
  const ladder = (bands ?? []).slice().sort((a, b) => a.minScore - b.minScore);
  const category = (client.category ?? "").trim();
  const fallback = isRuleProfile(category) ? category : null;
  if (!ladder.length) return { band: null, rule: fallback };

  const byScore = client.score != null ? ladder.findIndex((b) => client.score! >= b.minScore && client.score! <= b.maxScore) : -1;
  const index = byScore >= 0 ? byScore : ladder.findIndex((b) => b.id === category);
  if (index < 0) return { band: null, rule: fallback };

  const band = ladder[index];
  return { band, rule: isRuleProfile(band.id) ? band.id : ruleForPosition(index, ladder.length) };
}
