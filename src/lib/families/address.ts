/**
 * The household's address on a family (2026-12-16, Ahpal Financial Services).
 * Behind the firm switch `familyAddressAndCode`, New family and the family's
 * Details ask for it, and members take it (lib/families/shared-details).
 */
export const FAMILY_ADDRESS_FLAG = "familyAddressAndCode";

export type FamilyAddress = {
  line1?: string;
  city?: string;
  state?: string;
  pincode?: string;
  country?: string;
};

export type FamilyAddressForm = Required<FamilyAddress>;

export const emptyAddressForm = (): FamilyAddressForm => ({ line1: "", city: "", state: "", pincode: "", country: "" });

export function toAddressForm(a: FamilyAddress | null | undefined): FamilyAddressForm {
  const f = emptyAddressForm();
  for (const k of Object.keys(f) as Array<keyof FamilyAddressForm>) f[k] = String(a?.[k] ?? "");
  return f;
}

/** Trimmed, or null when nothing was typed. A country alone is not an address. */
export function cleanFamilyAddress(a: FamilyAddress | null | undefined): FamilyAddress | null {
  const out: FamilyAddress = {};
  for (const k of ["line1", "city", "state", "pincode"] as const) {
    const v = String(a?.[k] ?? "").trim();
    if (v) out[k] = v;
  }
  if (!Object.keys(out).length) return null;
  out.country = String(a?.country ?? "").trim() || "India";
  return out;
}

export function formatFamilyAddress(a: FamilyAddress | null | undefined): string {
  return [a?.line1, a?.city, a?.state, a?.pincode, a?.country].map((v) => String(v ?? "").trim()).filter(Boolean).join(", ");
}
