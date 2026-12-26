/**
 * A scheme's past performance — the server half: downloads NAV history
 * (mfapi.in) and attaches the figures to proposal lines. The maths and the
 * wording are in scheme-performance-core.ts, which the browser may import.
 */

import { fetchMfApiScheme, parseMfApiDate } from "@/lib/finance/mfapi";
import { fillMissingPerformance, performanceFrom, reName, strip, type NavPoint, type SchemePerformance } from "./scheme-performance-core";

export * from "./scheme-performance-core";

/** A scheme's NAVs, ascending, from mfapi.in. */
export async function loadNavPoints(code: string): Promise<{ points: NavPoint[]; meta: { schemeName?: string; fundHouse?: string; category?: string } } | null> {
  const s = await fetchMfApiScheme(code).catch(() => null);
  if (!s || !Array.isArray(s.data) || s.data.length === 0) return null;
  const points = s.data
    .map((p) => {
      const iso = parseMfApiDate(p.date);
      const nav = Number(p.nav);
      return iso && Number.isFinite(nav) && nav > 0 ? { t: new Date(iso).getTime(), nav } : null;
    })
    .filter((p): p is NavPoint => !!p)
    .sort((a, b) => a.t - b.t);
  return { points, meta: { schemeName: s.meta?.scheme_name, fundHouse: s.meta?.fund_house, category: s.meta?.scheme_category } };
}

// One NAV history download per scheme per few hours per process: a proposal is
// saved several times while it is built, and most firms recommend the same
// handful of schemes.
const TTL = 6 * 3600_000;
const cache = new Map<string, { at: number; value: SchemePerformance | null }>();

export async function getSchemePerformance(code: string, schemeName?: string | null): Promise<SchemePerformance | null> {
  const key = String(code).replace(/[^0-9A-Za-z]/g, "").slice(0, 20);
  if (!key) return null;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return reName(hit.value, schemeName);
  const loaded = await loadNavPoints(key);
  // The proposal's own scheme name decides IDCW; mfapi's is the fallback.
  const value = loaded ? performanceFrom(key, schemeName ?? loaded.meta.schemeName, loaded.points) : null;
  // A failed download is not cached for long: the next save tries again.
  if (value || cache.size < 2000) cache.set(key, { at: value ? Date.now() : Date.now() - TTL + 10 * 60_000, value });
  return value;
}

/** The proposal lines' MF schemes with their performance attached, fresh
 *  from the NAV source (cached a few hours). Any figure sent by the browser is
 *  dropped first. Bounded in time: a slow NAV source never holds up a save
 *  for long; `previous` (what the database holds) fills what could not be
 *  fetched. Call it OUTSIDE a transaction — it goes to the network. */
const LEAVING = new Set(["switch", "redeem", "redeem_repurchase", "sip_stop", "sip_change"]);
const INTO = new Set(["stp", "switch", "redeem_repurchase"]);

export async function withSchemePerformance<T extends Record<string, any>>(
  products: T[],
  previous: unknown = [],
  opts: { timeoutMs?: number } = {},
): Promise<T[]> {
  const wanted = new Map<string, string | null>();
  for (const it of products) {
    if (it?.kind !== "mf") continue;
    // A switch / redemption leaves its scheme — the client needs the returns
    // of where money GOES (an STP's or a switch's target), not where it leaves.
    if (it.schemeCode && !LEAVING.has(it.recommendationType)) wanted.set(String(it.schemeCode), it.schemeName ?? null);
    if (INTO.has(it.recommendationType) && it.toSchemeCode) wanted.set(String(it.toSchemeCode), it.toSchemeName ?? null);
  }
  if (!wanted.size) return products.map(strip);

  const found = new Map<string, SchemePerformance>();
  const work = Promise.all(
    [...wanted].map(async ([code, name]) => {
      const p = await getSchemePerformance(code, name).catch(() => null);
      if (p) found.set(code, p);
    }),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work, new Promise((r) => { timer = setTimeout(r, opts.timeoutMs ?? 8000); })]);
  clearTimeout(timer);

  const fresh = products.map((it) => {
    if (it?.kind !== "mf") return it;
    const out: Record<string, any> = strip(it);
    const perf = it.schemeCode && !LEAVING.has(it.recommendationType) ? found.get(String(it.schemeCode)) : undefined;
    if (perf) out.performance = reName(perf, it.schemeName);
    const toPerf = INTO.has(it.recommendationType) && it.toSchemeCode ? found.get(String(it.toSchemeCode)) : undefined;
    if (toPerf) out.toPerformance = reName(toPerf, it.toSchemeName);
    return out as T;
  });
  return fillMissingPerformance(fresh, previous);
}
