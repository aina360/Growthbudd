// The place line on a client's profile card (the left column of the client page).
//
// Every firm sees "City, State". With the firm switch `clientProfileFullAddress`
// (Shah Financial Services, 2026-12-21) the card shows the whole address instead:
// the address lines, city, state, pincode and country, in that order. Pure, so it
// is tested without the page.

export const CLIENT_FULL_ADDRESS_FLAG = "clientProfileFullAddress";

const FULL_ORDER = ["line1", "line2", "line3", "city", "state", "pincode", "country"] as const;

export function profilePlace(address: unknown, full: boolean): string {
  if (!address || typeof address !== "object") return "";
  const a = address as Record<string, unknown>;
  const keys = full ? FULL_ORDER : (["city", "state"] as const);
  const parts: string[] = [];
  for (const k of keys) {
    const v = String(a[k] ?? "").trim();
    // A pincode that is also written inside the lines would print twice; keep the first.
    if (v && !parts.some((p) => p.toLowerCase() === v.toLowerCase())) parts.push(v);
  }
  return parts.join(", ");
}
