/**
 * Saving an edit form over a record that moved on: send only what the person
 * changed, so their edits land on the latest record and everything else keeps
 * its newer value. Both sides are pure (tests/client-form-changes.test.ts).
 */

type Values = Record<string, unknown>;

/** Equal as the API would receive them: an undefined property is an absent one. */
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The fields of `now` that differ from `opened`, both built from the form the
 * same way. Fields in one `together` group go as a set: one dropdown writes them
 * both, so half of it would leave the other half of someone else's value.
 */
export function changedFields(opened: Values, now: Values, together: string[][] = []): Values {
  const changed = new Set(Object.keys(now).filter((k) => now[k] !== undefined && !same(now[k], opened[k])));
  for (const group of together) {
    if (group.some((k) => changed.has(k))) group.forEach((k) => { if (now[k] !== undefined) changed.add(k); });
  }
  return Object.fromEntries(Object.entries(now).filter(([k]) => changed.has(k)));
}

const ADDRESS_PARTS = ["line1", "city", "state", "pincode", "country"] as const;
export type Address = Partial<Record<(typeof ADDRESS_PARTS)[number], string>>;

/** The address on file with only the parts the person changed put over it. */
export function mergeAddress(
  onFile: Address | null | undefined,
  opened: Address | null | undefined,
  typed: Address,
): Address {
  const out: Address = { ...(onFile ?? {}) };
  for (const part of ADDRESS_PARTS) {
    const value = typed[part] ?? "";
    if (value === (opened?.[part] ?? "")) continue;
    if (value) out[part] = value;
    else delete out[part];
  }
  return out;
}
