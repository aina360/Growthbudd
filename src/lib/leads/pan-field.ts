import { z } from "zod";

/**
 * A lead's PAN (2026-12-10). Optional — a lead often has none yet — but one that IS typed must be
 * a real PAN: `normalizePan` turns anything else into null, so without this check a typo was saved
 * as "no PAN" and nobody was told.
 */
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export const PAN_PROBLEM = "Enter a valid PAN, like ABCDE1234F.";

/** The message for a typed PAN that is not valid; null when it is blank or fine. */
export function panProblem(value: string | null | undefined): string | null {
  const v = (value ?? "").trim().toUpperCase();
  return v === "" || PAN_RE.test(v) ? null : PAN_PROBLEM;
}

/** The API's field: blank is allowed (it clears the PAN), anything else must be a PAN. */
export const panInput = z
  .string()
  .refine((v) => panProblem(v) === null, PAN_PROBLEM)
  .optional();
