/**
 * What the client already holds, against a recommended scheme — PURE.
 *
 *  - the same scheme: "Already holds this scheme (₹4.2 L)" — not wrong, but
 *    the RM should say it is a top-up;
 *  - another fund in the same equity category: two Mid Cap funds mostly own
 *    the same stocks, so the second adds cost, not diversification.
 *
 * It compares CATEGORIES, not the stocks inside the funds — the CRM has no
 * portfolio holdings data — and says so.
 */

import type { ProposalLineItem } from "@/db/schema/proposals";
import type { HeldScheme } from "./snapshot";
import { buysNothing, goesInto, isLeaving, recommendationType } from "./items";
import { memberIdOf } from "./members-core";

export type HoldingNote = { tone: "info" | "warning"; text: string };

const BUCKETS: Array<[RegExp, string]> = [
  [/large\s*&\s*mid|large\s*and\s*mid/i, "Large & Mid Cap"],
  [/flexi\s*cap/i, "Flexi Cap"],
  [/multi\s*cap/i, "Multi Cap"],
  [/large\s*cap|bluechip/i, "Large Cap"],
  [/mid\s*cap/i, "Mid Cap"],
  [/small\s*cap/i, "Small Cap"],
  [/elss|tax\s*saver/i, "ELSS"],
  [/focused/i, "Focused"],
  [/\bvalue\b|contra/i, "Value / Contra"],
];

/** The equity category a fund competes in, or null (index, debt, hybrid …). */
export function equityBucket(category?: string | null, name?: string | null): string | null {
  const s = `${category ?? ""} ${name ?? ""}`;
  if (/index|nifty|sensex|etf|debt|liquid|gilt|hybrid|balanced|arbitrage|gold|fund of fund|fof/i.test(category ?? "")) return null;
  for (const [re, b] of BUCKETS) if (re.test(category ?? "") || (!category && re.test(s))) return b;
  return null;
}

const inr = (n: number) =>
  n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(2)} L` : `₹${Math.round(n).toLocaleString("en-IN")}`;

/** The scheme a line puts money INTO (an STP's / switch's target), or null. */
export function intoScheme(it: ProposalLineItem | any): { code: string | null; name: string; category: string | null } | null {
  if (it?.kind !== "mf") return null;
  const rt = recommendationType(it);
  // A changed SIP is already in what they hold.
  if (buysNothing(it) || rt === "swp" || rt === "sip_change") return null;
  if (goesInto(rt)) {
    return it.toSchemeName ? { code: it.toSchemeCode ?? null, name: it.toSchemeName, category: it.toCategory ?? null } : null;
  }
  return it.schemeName ? { code: it.schemeCode ?? null, name: it.schemeName, category: it.category ?? null } : null;
}

const amcKey = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\b(mutual|fund|mf|asset|management|amc|co|company|ltd|limited|india)\b/g, " ").replace(/\s+/g, " ").trim();

/** Two fund houses we know to be different. Unknown is not different. */
export function differentAmc(a?: string | null, b?: string | null): boolean {
  const x = amcKey(a ?? ""), y = amcKey(b ?? "");
  if (!x || !y) return false;
  return !(x.startsWith(y) || y.startsWith(x) || x.split(" ")[0] === y.split(" ")[0]);
}

export function lineHoldingNotes(index: number, items: Array<ProposalLineItem | any>, held: HeldScheme[] | null | undefined): HoldingNote[] {
  const into = intoScheme(items[index]);
  if (!into) return [];
  const notes: HoldingNote[] = [];
  const same = into.code ? (held ?? []).filter((h) => h.schemeCode === into.code) : [];
  if (same.length) {
    notes.push({ tone: "info", text: `Already holds this scheme (${inr(same.reduce((s, h) => s + h.value, 0))}) — this adds to it.` });
  }
  const bucket = equityBucket(into.category, into.name);
  if (bucket) {
    // A switch's or repurchase's own source is the money leaving — not an overlap.
    const leaving = isLeaving(items[index]?.recommendationType) && items[index]?.schemeCode ? String(items[index].schemeCode) : null;
    const others = (held ?? []).filter(
      (h) => h.schemeCode !== into.code && h.schemeCode !== leaving && equityBucket(h.category, h.schemeName) === bucket
    );
    if (others.length) {
      const top = others[0];
      notes.push({
        tone: "warning",
        text: `Also holds ${top.schemeName} (${inr(top.value)})${others.length > 1 ? ` and ${others.length - 1} more` : ""} — another ${bucket} fund. Funds in one category mostly own the same stocks.`,
      });
    }
    const lines = items
      .map((it, j) => ({ j, s: intoScheme(it) }))
      // Two members of a family may well hold the same kind of fund.
      .filter(({ j, s }) => j !== index && memberIdOf(items[j]) === memberIdOf(items[index]) && s && s.code !== into.code && equityBucket(s.category, s.name) === bucket);
    if (lines.length) {
      notes.push({ tone: "warning", text: `Line ${lines.map((l) => l.j + 1).join(", ")} is also a ${bucket} fund.` });
    }
  }
  return notes;
}
