/** The policy sheet, read as it is written: what a word means, and which client a row without a PAN is. Pure. */
import { nameMatchKey } from "@/lib/rta/client-match";
import { segmentOfType } from "../segment";

/** Half-yearly before yearly: the one word holds the other. */
export function frequencyIn(v: string): string | null {
  const s = v.toLowerCase().trim();
  if (!s) return "annual";
  if (/single|one.?time|lump/.test(s)) return "single";
  if (/half|semi|bi.?annual/.test(s)) return "semi_annual";
  if (/quarter/.test(s)) return "quarterly";
  if (/month/.test(s)) return "monthly";
  return /annual|year|annum/.test(s) ? "annual" : null;
}

/** `over` = its period ended more than a month ago. Null when the word says nothing we know: the row is reported, never taken as in force. */
export function statusIn(v: string, over: boolean): string | null {
  const s = v.toLowerCase().replace(/[^a-z]+/g, " ").trim();
  if (!s) return over ? "lapsed" : "active";
  if (/cancel/.test(s)) return "cancelled";
  if (/surrender/.test(s)) return "surrendered";
  if (/matur/.test(s)) return "matured";
  if (/not renew|lapse|expire|lost|inactive|not active|not in force/.test(s)) return "lapsed";
  if (/underwrit/.test(s)) return "in_underwriting";
  if (/propos|pending/.test(s)) return "proposed";
  if (/renewed/.test(s)) return over ? "matured" : "active";
  return /active|in ?force|issued|live|due/.test(s) ? "active" : null;
}

/** A cover that runs a year ends on the day it falls due; a life policy's end is its maturity. */
export const dueIn = (type: string, due: string | null, ends: string | null): string | null => due ?? (segmentOfType(type) === "life" ? null : ends);

export type Known = { id: string; name: string; phones: string[] };
const last10 = (v: string) => v.replace(/[^0-9]/g, "").slice(-10);

/** By name, and by mobile when two share it. A row that fits more than one client is left for a person. */
export function clientIn(known: ReadonlyMap<string, Known[]>, name: string, mobile: string): { id: string } | { error: string } {
  const same = known.get(nameMatchKey(name)) ?? [], phone = last10(mobile);
  const hit = same.length > 1 && phone.length === 10 ? same.filter((c) => c.phones.some((p) => last10(p) === phone)) : same;
  if (hit.length === 1) return { id: hit[0].id };
  return { error: same.length ? `more than one client is called ${name}: add the PAN` : `no client called ${name}` };
}
export function byName(clients: readonly Known[]): Map<string, Known[]> {
  const m = new Map<string, Known[]>();
  for (const c of clients) { const k = nameMatchKey(c.name); if (k) m.set(k, [...(m.get(k) ?? []), c]); }
  return m;
}
