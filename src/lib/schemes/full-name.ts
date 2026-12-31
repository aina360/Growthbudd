/**
 * Which plan and option a scheme is, when AMFI's file does not say.
 *
 * AMFI's NAV file has Plan and Option columns since August 2026 and leaves them
 * blank for ~5,600 schemes (HSBC, ICICI Prudential, Kotak, UTI …), so four
 * different schemes were all called "HSBC Small Cap Fund" and the picker showed
 * the same name four times at four NAVs (Investment Options, 2026-12-04).
 * In order:
 *
 *   1. the name itself already says it — left alone;
 *   2. the mfapi catalogue's name for the same code says it — that name is used;
 *   3. the option from the ISIN (a scheme with a reinvestment ISIN pays IDCW,
 *      the others are Growth), and the plan from the NAV: launched level, the
 *      Direct plan carries no commission, so of a pair of one option the
 *      dearer is Direct. Only an exact pair on the same NAV date is read that
 *      way. An IDCW pair must also agree with the ISIN order, because payouts
 *      move its NAV.
 *
 * What cannot be told stays unsaid: never a guessed plan.
 *
 * Every firm's scheme search does this (2026-12-29); it began as one firm's
 * switch.
 */

export type NavRow = { code: string; name: string; isin?: string | null; isinReinvest?: string | null; nav: number | null; navDate?: string | null; altName?: string | null };
export type PlanOption = { plan: "regular" | "direct" | null; option: "growth" | "idcw" | null };

const bare = (n: string) => n.replace(/dividend[\s-]*yield/gi, " ");
const says = {
  plan: (n: string) => (/\b(direct|dir)\b/i.test(n) ? "direct" as const : /\b(regular|reg)\b/i.test(n) ? "regular" as const : null),
  option: (n: string) => (/\b(idcw|dividend|payout|reinvest\w*)\b|income\s+distribution/i.test(bare(n)) ? "idcw" as const : /\b(growth|cumulative)\b/i.test(n) ? "growth" as const : null),
};
export const readPlanOption = (name: string): PlanOption => ({ plan: says.plan(name), option: says.option(name) });

const hasReinvest = (r: NavRow) => /^INF/i.test((r.isinReinvest ?? "").trim());

/** Plan and option per code, for the rows of ONE scheme name. */
export function inferPlanOption(rows: NavRow[]): Map<string, PlanOption> {
  const out = new Map<string, PlanOption>();
  for (const r of rows) {
    const own = readPlanOption(r.name);
    const alt = r.altName ? readPlanOption(r.altName) : { plan: null, option: null };
    out.set(r.code, { plan: own.plan ?? alt.plan, option: own.option ?? alt.option ?? (r.isin ? (hasReinvest(r) ? "idcw" : "growth") : null) });
  }
  const pair = (option: "growth" | "idcw") => {
    const p = rows.filter((r) => out.get(r.code)!.option === option);
    if (p.length !== 2 || p.some((r) => out.get(r.code)!.plan) || !p.every((r) => Number(r.nav) > 0) || p[0].navDate !== p[1].navDate) return null;
    if (p[0].nav === p[1].nav) return null;
    const [direct, regular] = [...p].sort((a, b) => Number(b.nav) - Number(a.nav));
    return { direct, regular };
  };
  const g = pair("growth");
  if (g) { out.get(g.direct.code)!.plan = "direct"; out.get(g.regular.code)!.plan = "regular"; }
  const d = pair("idcw");
  if (d && g && rows.length === 4 && rows.every((r) => r.isin)) {
    // ISINs of one plan are issued together: the two halves of the sorted four are the two plans.
    const half = [...rows].sort((a, b) => String(a.isin).localeCompare(String(b.isin))).map((r) => r.code);
    const sameHalf = (a: string, b: string) => Math.floor(half.indexOf(a) / 2) === Math.floor(half.indexOf(b) / 2);
    if (sameHalf(d.direct.code, g.direct.code) && sameHalf(d.regular.code, g.regular.code)) {
      out.get(d.direct.code)!.plan = "direct"; out.get(d.regular.code)!.plan = "regular";
    }
  }
  return out;
}

/** The name to show and store: what it already says, plus what it leaves out. */
export function fullSchemeName(row: NavRow, po: PlanOption): string {
  const own = readPlanOption(row.name);
  if (own.option && own.plan) return row.name;
  if (row.altName) { const alt = readPlanOption(row.altName); if (alt.option && (alt.plan || !own.plan)) return row.altName.trim(); }
  const add = [!own.plan && po.plan ? (po.plan === "direct" ? "Direct Plan" : "Regular Plan") : null,
    !own.option && po.option ? (po.option === "idcw" ? "IDCW Option" : "Growth Option") : null].filter(Boolean);
  return [row.name.trim(), ...add].join(" - ");
}

/** Regular Growth first, Direct last: what a distributor's client buys. */
export const planRank = (po: PlanOption): number =>
  (po.plan === "direct" ? 4 : po.plan === "regular" ? 0 : 1) + (po.option === "growth" ? 0 : po.option === "idcw" ? 2 : 1);
