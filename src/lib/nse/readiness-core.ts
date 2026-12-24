/**
 * Can this client transact on NSE? — read from NSE's CLIENT_DETAIL_REPORT.
 * Pure; safe to import in the browser.
 *
 * Four things must be true before an order goes through (NSE's detailed FAQ
 * 5.18): the client has authorised the UCC (or an account opening form is
 * uploaded), FATCA is filed, KYC is registered for every holder, and a bank
 * account is active. Until now the CRM showed none of them and the RM learnt
 * of it from a rejected order.
 */

export type HolderFacts = { name: string; kyc: string | null; kycRemark: string | null; fatca: boolean | null; form: boolean | null; auth: string | null; authAt: string | null };
export type BankFacts = { index: number; bank: string; accountMasked: string; type: string | null; status: string | null; remark: string | null };
export type ClientFacts = {
  uccStatus: string | null;
  remediation: string | null;
  authStatus: string | null;
  demat: string | null;
  holders: HolderFacts[];
  banks: BankFacts[];
};

export type ReadyState = "done" | "todo" | "problem" | "unknown";
export type ReadyItem = { key: "auth" | "kyc" | "fatca" | "bank"; label: string; state: ReadyState; detail: string };

const v = (row: Record<string, unknown>, k: string): string => {
  // NSE's sample has stray spaces inside some keys and "-" for blank.
  const raw = row[k] ?? row[` ${k}`] ?? row[`${k} `];
  const t = raw == null ? "" : String(raw).trim();
  return t === "-" ? "" : t;
};
const yn = (t: string): boolean | null => (t === "" ? null : /^(Y|YES|1)$/i.test(t));
const mask = (a: string) => (a.length <= 4 ? a : `XXXX${a.slice(-4)}`);

export function readClientFacts(row: Record<string, unknown>): ClientFacts {
  const holders: HolderFacts[] = [];
  for (const [who, facts] of [["primary", "first"], ["second", "second"], ["third", "third"]] as const) {
    const name = v(row, `${who}_holder_name`);
    if (!name) continue;
    const f = `${facts}_holder`;
    const fatca = yn(v(row, `${f}_fatca_exists`));
    const forms = [`${f}_normal_aof_exists`, `${f}_direct_aof_exists`, `${f}_aof_exists`, `${f}_eLog_exists`, `${f}_elog_exists`].map((k) => yn(v(row, k)));
    holders.push({
      name,
      kyc: v(row, `${who}_holder_kyc_status`) || null,
      kycRemark: v(row, `${who}_holder_kyc_status_remarks`) || null,
      fatca,
      form: forms.some((x) => x === true) ? true : forms.some((x) => x === false) ? false : null,
      auth: v(row, `${f}_auth_status`) || null,
      authAt: v(row, `${f}_auth_datetime`) || null,
    });
  }
  const banks: BankFacts[] = [];
  for (const i of [1, 2, 3, 4, 5]) {
    const acct = v(row, `bank${i}_account_no`);
    if (!acct) continue;
    banks.push({ index: i, bank: v(row, `bank${i}_name`), accountMasked: mask(acct), type: v(row, `bank${i}_account_type`) || null, status: v(row, `bank${i}_status`) || null, remark: v(row, `bank${i}_rejection_remarks`) || null });
  }
  return { uccStatus: v(row, "ucc_status") || null, remediation: v(row, "ucc_remediation") || null, authStatus: v(row, "auth_status") || null, demat: v(row, "demat_status") || null, holders, banks };
}

const GOOD = /^(SUCCESS|AUTHORI[SZ]ED?|DONE|Y|YES|ACTIVE|APPROVED|VERIFIED|VALID|COMPLETED)$/i;
const BAD = /REJECT|FAIL|EXPIRED|INVALID|NOT\s*VERIF/i;
const active = (s: string | null) => !!s && GOOD.test(s.trim());

export function uccActive(f: ClientFacts): boolean {
  return active(f.uccStatus);
}

function kycState(h: HolderFacts): ReadyState {
  const t = `${h.kyc ?? ""} ${h.kycRemark ?? ""}`.trim();
  if (!t) return "unknown";
  if (BAD.test(t) || /HOLD|DEACTIV|NOT AVAILABLE|INCOMPLETE/i.test(t)) return "problem";
  if (/VALIDATED|VERIFIED|REGISTERED|SUCCESS/i.test(t) || active(h.kyc)) return "done";
  return "todo";
}

/** The four checks. An active UCC settles all but the bank: NSE already passed them. */
export function readiness(f: ClientFacts): ReadyItem[] {
  const live = uccActive(f);
  const many = f.holders.length > 1;
  const pendingNames = (bad: HolderFacts[]) => (many ? `: ${bad.map((h) => h.name).join(", ")}` : "");

  const notAuth = f.holders.filter((h) => !active(h.auth));
  const anyForm = f.holders.length > 0 && f.holders.every((h) => h.form === true);
  const authDone = live || active(f.authStatus) || (f.holders.length > 0 && !notAuth.length) || anyForm;
  const fatcaMissing = f.holders.filter((h) => h.fatca === false);
  const fatcaKnown = f.holders.some((h) => h.fatca != null);
  const fatcaState: ReadyState = live || (fatcaKnown && !fatcaMissing.length) ? "done" : fatcaKnown ? "todo" : "unknown";
  const auth: ReadyItem = {
    key: "auth",
    label: "Client authorised the account",
    state: authDone ? "done" : f.holders.some((h) => h.auth && BAD.test(h.auth)) ? "problem" : "todo",
    detail: authDone
      ? "Done"
      : fatcaState === "todo"
        ? "NSE sends its link only after FATCA is filed"
        : `Waiting for the client on NSE's link${pendingNames(notAuth)}. The link works for 10 working days`,
  };

  const kycs = f.holders.map((h) => ({ h, s: kycState(h) }));
  const kycBad = kycs.filter((x) => x.s === "problem").map((x) => x.h);
  const kycWait = kycs.filter((x) => x.s === "todo").map((x) => x.h);
  const kycState_: ReadyState = kycBad.length ? "problem" : live ? "done" : kycWait.length ? "todo" : kycs.length && kycs.every((x) => x.s === "done") ? "done" : "unknown";
  const kyc: ReadyItem = {
    key: "kyc",
    label: "KYC",
    state: kycState_,
    detail:
      kycState_ === "problem"
        ? `${kycBad[0].kycRemark ?? kycBad[0].kyc ?? "Not accepted"}${pendingNames(kycBad)}`
        : kycState_ === "todo"
          ? `Being checked at the KRA${pendingNames(kycWait)}`
          : kycState_ === "done"
            ? "Registered"
            : "NSE has not checked it yet",
  };

  const fatca: ReadyItem = {
    key: "fatca",
    label: "FATCA",
    state: fatcaState,
    detail: fatcaState === "done" ? "Filed" : fatcaState === "todo" ? `Not filed${pendingNames(fatcaMissing)}` : "NSE does not say",
  };

  const good = f.banks.filter((b) => active(b.status));
  const badBank = f.banks.find((b) => b.status && BAD.test(b.status));
  const bank: ReadyItem = good.length
    ? { key: "bank", label: "Bank account", state: "done", detail: good.map((b) => `${b.bank || "Bank"} ${b.accountMasked}`).join(", ") }
    : badBank
      ? { key: "bank", label: "Bank account", state: "problem", detail: `${badBank.remark || "Not verified"} — upload a cancelled cheque; NSE usually clears it in an hour` }
      : f.banks.length && f.banks.some((b) => b.status)
        ? { key: "bank", label: "Bank account", state: "todo", detail: "NSE is verifying it" }
        : { key: "bank", label: "Bank account", state: live ? "done" : "unknown", detail: live ? "On NSE" : "NSE does not say" };

  return [auth, kyc, fatca, bank];
}
