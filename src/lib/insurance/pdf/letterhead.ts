/** What stands on the firm's insurance PDFs: name, address, logo, contacts and the standing notes. Pure. */

export type TeamContact = { name: string; role: string; phone: string; email: string };
export type LetterheadSettings = { name?: string; address?: string; phone?: string; email?: string; logo?: string; team?: TeamContact[]; points?: string[] };
export type Letterhead = { name: string; address: string; phone: string; email: string; logo: string | null; firmLogoUrl: string | null; team: TeamContact[]; points: string[] };

export const MOTOR_POINTS = [
  "24x7 claim assistance is available.", "Please ensure NCB declaration is accurate.", "Claim must be reported within 3 days of the incident.",
  "Kindly cross-check all details mentioned in the quotation.", "Cashless benefit is available at network garages.", "In case of theft, FIR must be lodged within 48 hours.",
  "Third party liability is as per Government law.",
];
/** A logo is kept with the settings, so it stays small. */
export const LOGO_MAX_BYTES = 300 * 1024;

type Firm = { displayName: string | null; legalName: string | null; phone: string | null; email: string | null; logoUrl: string | null; address?: { line1?: string; line2?: string; city?: string; state?: string; pincode?: string } | null };

/** The firm's insurance details, each falling back to its own profile. */
export function letterheadOf(firm: Firm, saved: LetterheadSettings): Letterhead {
  const a = firm.address, own = a ? [a.line1, a.line2, [a.city, a.state].filter(Boolean).join(", "), a.pincode].filter(Boolean).join(", ") : "";
  return {
    name: saved.name || firm.displayName || firm.legalName || "", address: saved.address || own, phone: saved.phone || firm.phone || "", email: saved.email || firm.email || "",
    // Another name never goes under the firm's own logo.
    logo: saved.logo || null, firmLogoUrl: saved.name && saved.name !== firm.displayName ? null : firm.logoUrl, team: saved.team ?? [], points: saved.points?.length ? saved.points : MOTOR_POINTS,
  };
}
