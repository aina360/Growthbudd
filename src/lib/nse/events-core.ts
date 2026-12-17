/** Wording shared by the NSE events (lib/nse/reminders.ts) — pure, so it is tested. */

const KIND_WORD: Record<string, string> = {
  purchase: "purchase",
  redemption: "redemption",
  switch: "switch",
  xsip: "SIP",
  stp: "STP",
  swp: "SWP",
};

function inr(v: unknown): string | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : null;
}

/** "SIP of ₹5,000 in HDFC Flexi Cap" — read after "your" in the client's email. */
export function describeOrder(o: { kind: string; amount: unknown; scheme_name?: string | null; schemeName?: string | null }): string {
  const word = KIND_WORD[o.kind] ?? "request";
  const amt = inr(o.amount);
  const scheme = o.scheme_name ?? o.schemeName ?? null;
  return `${word}${amt ? ` of ${amt}` : ""}${scheme ? ` in ${scheme}` : ""}`;
}
