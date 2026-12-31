/**
 * Leaves sign-in secrets out of a record before it is logged or sent to a browser: password and
 * token hashes, 2-step codes and keys, saved connection secrets. By field name, at any depth, in
 * camelCase and snake_case. A yes / no or a null under such a name says nothing secret and stays.
 */
const SECRET_NAME =
  /^(password|passwd|pwd)$|password(hash)?$|^(two|2)fa(secret|backupcodes)$|(token|code|otp)hash$|^(claim|lease|access|refresh|resume|id)token$|^encryptedconfig$|(client|api|totp|webhook|signing)secret$|^secret$|^(api|private|encryption)key$/;

export const isSecretName = (name: string): boolean => SECRET_NAME.test(name.replace(/[^a-z0-9]/gi, "").toLowerCase());

/** The record as JSON would hold it, without its secrets. */
export function stripSecrets<T>(value: T): T {
  if (value == null) return value;
  return JSON.parse(JSON.stringify(value, (name, v) =>
    (typeof v === "string" || (typeof v === "object" && v !== null)) && isSecretName(name) ? undefined : v)) as T;
}
