/**
 * The OAuth scopes the Zoho connection asks for.
 *
 * A firm that only READS its Zoho into Aina (feature flag `zohoApiPull`, FinFreedom33 2026-12-23) and
 * does not write back (`zohoWriteBack`) gets READ scopes alone: the token Zoho issues cannot create,
 * change or delete anything. Every other firm keeps the scopes the two-way sync and the write-back need.
 */

export const ZOHO_READ_ONLY_SCOPES = [
  "ZohoCRM.modules.READ",
  "ZohoCRM.settings.READ",
  "ZohoCRM.org.READ",
  "ZohoCRM.users.READ",
  "ZohoCRM.coql.READ",
  "ZohoCRM.files.READ",
];

export const ZOHO_SYNC_SCOPES = ["ZohoCRM.modules.ALL", "ZohoCRM.settings.ALL", "ZohoCRM.org.READ", "ZohoCRM.users.READ", "ZohoCRM.coql.READ"];

export function zohoScopesFor(flags: Record<string, unknown> | undefined | null): string {
  const readOnly = flags?.zohoApiPull === true && flags?.zohoWriteBack !== true;
  return (readOnly ? ZOHO_READ_ONLY_SCOPES : ZOHO_SYNC_SCOPES).join(",");
}
