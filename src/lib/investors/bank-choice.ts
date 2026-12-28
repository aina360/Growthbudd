/**
 * The preferred bank of a Purchase, Additional purchase, Redemption or SIP
 * (registration, modification, rejection follow-up) — Shah Financial Services,
 * 2026-12-22 and 2026-12-28; firm flag `preferredBankChoice`.
 *
 * The bank to use is picked from the client's profile: on the New task row when
 * there is any bank (2026-12-28), on the Business Entry line when there is more
 * than one. What is stored is a short label — bank, last four of the account, IFSC — never an account
 * number, so it still reads right after the profile changes.
 *
 * Pure and client-safe.
 */

export const PREFERRED_BANK_FLAG = "preferredBankChoice";
export const PREFERRED_BANK_MAX = 120;
/** One bank for the whole Business Entry, from the client's profile (Investment Options, 2026-12-26). */
export const ENTRY_BANK_FLAG = "businessEntryBank";

const ASKING_REQUESTS = new Set([
  "purchase",
  "additional_purchase",
  "redemption",
  "sip_registration",
  "sip_modification",
  "sip_rejection_followup",
]);
// "lumpsum" is what a Purchase task books, so the bank picked there stays on the entry.
const ASKING_TXN_TYPES = new Set(["lumpsum", "additional_purchase", "redemption", "sip"]);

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

/**
 * The banks of a client's record: the list, else the one bank in the single
 * fields, which is all an older record may hold (the profile shows it).
 */
export function profileBankChoices(row: (BankAccount & { accounts?: unknown }) | undefined): string[] {
  const listed = bankChoices(row?.accounts);
  if (listed.length || !row) return listed;
  const one = bankLabel(row);
  return one ? [one] : [];
}
