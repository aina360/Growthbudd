/**
 * What an entry (or a client's lines) comes to, kind by kind. A SIP stopped and
 * a SIP started are opposite things: adding them up says ₹25,000 of business
 * for a ₹12,500 SIP moved from one scheme to another (Investment Options,
 * 2026-12-26). Pure.
 */

export type KindTotal = { key: string; label: string; amount: number };

const KINDS: ReadonlyArray<{ key: string; label: string; types: readonly string[] }> = [
  { key: "sip", label: "SIP started", types: ["sip", "sip_topup"] },
  { key: "sip_stop", label: "SIP stopped", types: ["sip_stop"] },
  { key: "lumpsum", label: "Lumpsum", types: ["lumpsum", "additional_purchase"] },
  { key: "redemption", label: "Redemption", types: ["redemption"] },
  { key: "swp", label: "SWP", types: ["swp"] },
  { key: "switch", label: "Switch", types: ["switch"] },
  { key: "stp", label: "STP", types: ["stp"] },
  { key: "other", label: "Others", types: ["other"] },
];

const paise = (n: number) => Math.round(n * 100) / 100;

/** Only the kinds present; "Net SIP" follows when a SIP was both started and stopped. */
export function kindTotals(lines: ReadonlyArray<{ type: string; amount: number | string | null }>): KindTotal[] {
  const sum = new Map<string, number>();
  for (const l of lines) {
    const kind = KINDS.find((k) => k.types.includes(l.type)) ?? KINDS[KINDS.length - 1];
    sum.set(kind.key, (sum.get(kind.key) ?? 0) + (Number(l.amount) || 0));
  }
  const out: KindTotal[] = KINDS.filter((k) => sum.has(k.key)).map((k) => ({ key: k.key, label: k.label, amount: paise(sum.get(k.key)!) }));
  if (sum.has("sip") && sum.has("sip_stop")) {
    out.splice(2, 0, { key: "net_sip", label: "Net SIP", amount: paise(sum.get("sip")! - sum.get("sip_stop")!) });
  }
  return out;
}
