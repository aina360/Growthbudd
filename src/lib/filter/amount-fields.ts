/**
 * Filter fields that ask about a client's investments. Someone without "Clients' investment
 * amounts" (lib/auth/money-access.ts) is not offered them, and a filter that uses one is refused:
 * a list of who has "AUM above 1 crore" tells the amount without showing it.
 * Insurance figures (sum assured, premium, claimed, settled) are not among them.
 * No server imports: the middleware and the filter popover both read this.
 */
import type { FilterAST } from "./ast";

const AMOUNT_FIELDS: ReadonlySet<string> = new Set([
  "aum", "active_sip_amount", "lifetime_inflow", // the client
  "amount", "target_amount", "current_value", // a transaction, SIP or goal reached through the client
]);

export function isAmountField(path: string): boolean {
  return AMOUNT_FIELDS.has(path.split(".").pop() ?? path);
}

export function asksAmounts(node: FilterAST): boolean {
  if (node.type === "group") return node.children.some(asksAmounts);
  const f = node.field;
  if (f.kind === "rel") return asksAmounts(f.predicate);
  return isAmountField(f.kind === "attr" ? f.path : f.key);
}
