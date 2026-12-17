/** The per-firm switch for the nominee form's Identity Number layout (see feature-flags.ts). */
export const NOMINEE_IDENTITY_FLAG = "nomineeIdentityNumber";

/** The kinds of ID a nominee's Identity Number can be (the Identity Type dropdown). */
export const NOMINEE_ID_TYPES = ["Aadhaar Card", "PAN Card", "Passport", "Voter ID", "Driving License"] as const;

/** A second switch: the dropdown offers Khushi Wealth's four kinds instead (no Voter ID). */
export const NOMINEE_FOUR_ID_TYPES_FLAG = "nomineeFourIdTypes";
export const NOMINEE_FOUR_ID_TYPES = ["PAN Card", "Passport", "Driving Licence", "Aadhaar Card"] as const;

/** Every value a saved nominee may hold, whichever list their firm is offered. */
export const NOMINEE_ID_TYPE_VALUES = [...NOMINEE_ID_TYPES, "Driving Licence"] as const;

export function nomineeIdTypes(fourTypes: boolean): string[] {
  return [...(fourTypes ? NOMINEE_FOUR_ID_TYPES : NOMINEE_ID_TYPES)];
}

/** Words the nominee form and the client page use, by layout. */
export function nomineeWords(identityNumber: boolean) {
  return identityNumber
    ? { idLabel: "Identity Number", idPlaceholder: "Identity number", docLabel: "Document Upload", docButton: "Upload document", docOnFile: "Document on file" }
    : { idLabel: "PAN no", idPlaceholder: "ABCDE1234F", docLabel: "PAN document", docButton: "Upload PAN", docOnFile: "PAN document on file" };
}
