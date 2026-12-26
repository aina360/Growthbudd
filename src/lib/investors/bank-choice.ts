/**
 * The preferred bank of an Additional purchase, Redemption or SIP (Shah
 * Financial Services, 2026-12-22; firm flag `preferredBankChoice`).
 *
 * A client with more than one bank account on their profile can have the one to
 * use picked on the New task row and on the Business Entry line. What is stored
 * is a short label — bank, last four of the account, IFSC — never an account
 * number, so it still reads right after the profile changes.
 *
 * Pure and client-safe.
 */

export const PREFERRED_BANK_FLAG = "preferredBankChoice";
export const PREFERRED_BANK_MAX = 120;
/** One bank for the whole Business Entry, from the client's profile (Investment Options, 2026-12-26). */
export const ENTRY_BANK_FLAG = "businessEntryBank";

const ASKING_REQUESTS = new Set(["additional_purchase", "redemption", "sip_registration"]);
const ASKING_TXN_TYPES = new Set(["additional_purchase", "redemption", "sip"]);

/** Does this New task request (lib/tasks/request-types key) ask for a bank? */
export const requestAsksBank = (requestKey: string): boolean => ASKING_REQUESTS.has(requestKey);
/** Does this Business Entry line type ask for a bank? */
export const txnAsksBank = (txnType: string): boolean => ASKING_TXN_TYPES.has(txnType);

export type BankAccount = { bankName?: string | null; accountMasked?: string | null; ifsc?: string | null };

/** "HDFC Bank ••1234 · HDFC0000123"; "" for an entry with no bank name. */
export function bankLabel(b: BankAccount): string {
  const name = (b.bankName ?? "").trim();
  if (!name) return "";
  const last4 = (b.accountMasked ?? "").replace(/[^0-9a-z]/gi, "").slice(-4);
  const ifsc = (b.ifsc ?? "").trim().toUpperCase();
  return [last4 ? `${name} ••${last4}` : name, ifsc].filter(Boolean).join(" · ").slice(0, PREFERRED_BANK_MAX);
}

/** The banks on a client's profile, as the labels to pick from. */
export function bankChoices(accounts: unknown): string[] {
  if (!Array.isArray(accounts)) return [];
  return [...new Set(accounts.map((b) => bankLabel((b ?? {}) as BankAccount)).filter(Boolean))];
}
