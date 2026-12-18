/**
 * What a registrar's mailback mail states about the file it carries, for the
 * import history: the registrar's request number and the ARN. Pure; the same
 * patterns as the backfill in migration 0386.
 *
 *   CAMS request      "234187213R49" — the request id, then R + the report (R2, R2A, R49)
 *   KFintech request  "WBTRN18205252", "WBMST5384076", "WSREG4822380"
 *   ARN               "ARN-249212", "ARN No. : 249212", "ARN Code 249212"
 *
 * A mail that states neither gives null — never a guess.
 */

const CAMS_REF = /\b(\d{6,12}R\d[0-9A-Z]{0,3})\b/;
const KFIN_REF = /\b(W[BS][A-Z]{2,5}\d{5,10})\b/;
const ARN = /\bARN(?:\s*(?:no|code|number))?[^0-9a-z]{0,4}(\d{3,7})\b/i;

export function mailReference(text: string | null | undefined): string | null {
  const t = text ?? "";
  return t.match(CAMS_REF)?.[1] ?? t.match(KFIN_REF)?.[1] ?? null;
}

export function mailArn(text: string | null | undefined): string | null {
  return (text ?? "").match(ARN)?.[1] ?? null;
}
