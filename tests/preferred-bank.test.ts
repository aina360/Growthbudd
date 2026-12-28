/**
 * Preferred bank on Additional purchase, Redemption and SIP (Shah Financial
 * Services, 2026-12-22): a per-firm switch; migration 0396 is for that firm only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FEATURE_FLAGS, sanitizeFeatureFlagOverride } from "@/config/feature-flags";
import { PREFERRED_BANK_FLAG, bankChoices, bankLabel, profileBankChoices, requestAsksBank, txnAsksBank } from "@/lib/investors/bank-choice";
import { LineInput } from "@/lib/business/entry-input";
import { mergeBanks, sameAccount } from "@/lib/rta/bank-merge";
import type { RtaBank, RtaFolioRecord } from "@/lib/rta/types";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

describe("preferred bank", () => {
  it("is asked for the purchase, redemption and SIP requests only", () => {
    for (const k of ["purchase", "additional_purchase", "redemption", "sip_registration", "sip_modification", "sip_rejection_followup"]) {
      expect(requestAsksBank(k)).toBe(true);
    }
    for (const k of ["switch", "stp", "swp", "sip_stop", "mandate_create", "bank_change"]) expect(requestAsksBank(k)).toBe(false);
    // A Purchase task books a "lumpsum" line, so that line keeps the bank.
    for (const t of ["lumpsum", "additional_purchase", "redemption", "sip"]) expect(txnAsksBank(t)).toBe(true);
    for (const t of ["switch", "stp", "swp", "sip_stop"]) expect(txnAsksBank(t)).toBe(false);
  });

  it("labels a bank with the last four of the account, never the whole number", () => {
    expect(bankLabel({ bankName: "HDFC Bank", accountMasked: "50100123456789", ifsc: "hdfc0000123" })).toBe("HDFC Bank ••6789 · HDFC0000123");
    expect(bankLabel({ bankName: "SBI", accountMasked: "XXXXXX 4321" })).toBe("SBI ••4321");
    expect(bankLabel({ bankName: " Axis " })).toBe("Axis");
    expect(bankLabel({ accountMasked: "1234" })).toBe("");
  });

  it("lists the banks on the profile once each, skipping blanks", () => {
    const a = { bankName: "SBI", accountMasked: "XXXX1111" };
    expect(bankChoices([a, { bankName: "" }, a, { bankName: "HDFC" }])).toEqual(["SBI ••1111", "HDFC"]);
    expect(bankChoices(null)).toEqual([]);
  });

  it("falls back to the single bank fields when the record has no list", () => {
    const one = { bankName: "SBI", accountMasked: "XXXX1111", ifsc: "SBIN0000001" };
    expect(profileBankChoices({ accounts: [], ...one })).toEqual(["SBI ••1111 · SBIN0000001"]);
    expect(profileBankChoices({ accounts: [{ bankName: "HDFC" }], ...one })).toEqual(["HDFC"]);
    expect(profileBankChoices({ accounts: [] })).toEqual([]);
    expect(profileBankChoices(undefined)).toEqual([]);
  });

  it("is offered on a task row when the member has even one bank", () => {
    expect(read("src/components/tasks/RequestTable.tsx")).toContain("banksOf(l).length > 0");
  });

  it("is accepted on a business entry line", () => {
    const line = LineInput.parse({ schemeName: "X Fund", amount: 5000, txnType: "redemption", preferredBank: " SBI ••1111 " });
    expect(line.preferredBank).toBe("SBI ••1111");
  });

  it("is a boolean flag a super admin can set for one firm", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === PREFERRED_BANK_FLAG && f.type === "boolean")).toBe(true);
    expect(sanitizeFeatureFlagOverride({ [PREFERRED_BANK_FLAG]: true })).toEqual({ [PREFERRED_BANK_FLAG]: true });
  });

  it("reaches every place a task or an entry line is saved and shown", () => {
    expect(read("src/lib/tasks/request-line-input.ts")).toContain("preferredBank: z.string()");
    expect(read("src/lib/tasks/book-business.ts")).toContain("preferredBank: (r as TableLine).preferredBank");
    expect(read("src/lib/business/create-entry.ts")).toContain("preferredBank: txnAsksBank(");
    expect(read("src/app/api/business-entries/[id]/route.ts")).toContain("replaceEntryLines("); // the same writer
    expect(read("src/components/tasks/TaskRequestSummary.tsx")).toContain("l.preferredBank");
    expect(read("src/app/dashboard/business-entries/[id]/page.tsx")).toContain("l.preferredBank");
  });

  it("serves the list only to a firm with the switch, within the viewer's access", () => {
    const route = read("src/app/api/investors/[id]/bank-accounts/route.ts");
    expect(route).toContain("license.featureFlags?.[PREFERRED_BANK_FLAG] !== true");
    expect(route).toContain("loadViewableInvestor");
  });

  it("is switched on by migration 0396 for ARN-173086 only", () => {
    const sql = read("drizzle/migrations/0396_shah_preferred_bank.sql");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS preferred_bank");
    expect(sql).toContain("= '173086'");
    expect(sql).toContain('"preferredBankChoice": true');
    expect(sql.match(/= '\d{6}'/g)).toHaveLength(1);
  });
});

describe("keeping every bank on a registrar import", () => {
  const hdfc: RtaBank = { bankName: "HDFC BANK LTD", accountMasked: "\u2022\u2022\u2022\u20221111", ifsc: "HDFC0000001" };
  const sbi: RtaBank = { bankName: "State Bank of India", accountMasked: "\u2022\u2022\u2022\u20222222" };

  it("knows one account however the registrar spells it", () => {
    expect(sameAccount(hdfc, { bankName: "HDFC Bank", accountMasked: "XXXX1111" })).toBe(true);
    expect(sameAccount(hdfc, { bankName: "HDFC", ifsc: "HDFC0000999" })).toBe(true);
    expect(sameAccount(hdfc, { bankName: "HDFC Bank", accountMasked: "9999" })).toBe(false);
    expect(sameAccount(hdfc, { bankName: "ICICI Bank", accountMasked: "1111", ifsc: "ICIC0000001" })).toBe(false);
  });

  it("takes each folio's bank once, the file's first staying first", () => {
    expect(mergeBanks([hdfc, {}, sbi, { ...hdfc }], []).map((b) => b.bankName)).toEqual(["HDFC BANK LTD", "State Bank of India"]);
  });

  it("drops nothing already on the profile and lists a shared account once", () => {
    const out = mergeBanks([sbi], [{ bankName: "Axis Bank", accountMasked: "3333" }, { bankName: "SBI", accountMasked: "2222", ifsc: "SBIN0000001" }]);
    // "SBI" and "State Bank of India" with no IFSC on one side are not assumed to be one bank.
    expect(out.map((b) => b.bankName)).toEqual(["State Bank of India", "Axis Bank", "SBI"]);
    const kept = mergeBanks([hdfc], [{ bankName: "Axis Bank", accountMasked: "3333" }, { bankName: "HDFC Bank", accountMasked: "1111", accountType: "Savings" }]);
    expect(kept).toEqual([{ ...hdfc, accountType: "Savings" }, { bankName: "Axis Bank", accountMasked: "3333" }]);
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("the registrar master import and a client's banks", () => {
  const keeps = randomUUID();
  const others = randomUUID();
  const pkg = randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let importRtaFolios: typeof import("@/lib/rta/import").importRtaFolios;
  let sql: typeof import("drizzle-orm").sql;
  const q = async <T = any>(t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem(async (tx) => (await tx.execute(t)).rows as T[]);
  const rec = (folio: string, bank: RtaBank): RtaFolioRecord =>
    ({
      rta: "kfintech", folioNumber: folio, amcCode: "100", amcName: "Some AMC",
      investor: { pan: "AAAPB1111A", name: "Two Banks", category: "individual" },
      nominees: [], bank,
      schemes: [{ schemeCode: "S1", schemeName: "Fund", units: 10, nav: 100, value: 1000 }],
      aum: 1000,
    }) as unknown as RtaFolioRecord;
  const load = (tenant: string, records: RtaFolioRecord[]) => withSystem((tx) => importRtaFolios(tx, tenant, records, { kind: "master" }));
  const banks = async (tenant: string) =>
    (await q<{ bank_accounts: RtaBank[] }>(sql`SELECT bank_accounts FROM investors WHERE tenant_id = ${tenant}::uuid AND pan = ${"AAAPB1111A"}`))[0]?.bank_accounts.map((b) => b.bankName);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    ({ importRtaFolios } = await import("@/lib/rta/import"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO packages (id, key, name) VALUES (${pkg}::uuid, ${"pb-" + pkg.slice(0, 6)}, 'Pb')`);
    for (const t of [keeps, others]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Banks', 'Banks', ${"ARN-PB-" + t.slice(0, 6)})`);
    }
    await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status, feature_flags_override)
                VALUES (${keeps}::uuid, ${pkg}::uuid, 'x', 'active', ${JSON.stringify({ [PREFERRED_BANK_FLAG]: true })}::jsonb)`);
  });
  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [keeps, others]) {
      for (const table of ["folios", "investors", "subscriptions"]) await q(sql`DELETE FROM ${sql.raw(table)} WHERE tenant_id = ${t}::uuid`).catch(() => {});
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM packages WHERE id = ${pkg}::uuid`).catch(() => {});
  });

  const axis: RtaBank = { bankName: "Axis Bank", accountMasked: "3333" };
  const hdfc: RtaBank = { bankName: "HDFC Bank", accountMasked: "1111" };
  const icici: RtaBank = { bankName: "ICICI Bank", accountMasked: "4444" };

  it("keeps every folio's bank, and keeps them when a later file has another", async () => {
    await load(keeps, [rec("F1", hdfc), rec("F2", axis)]);
    expect(await banks(keeps)).toEqual(["HDFC Bank", "Axis Bank"]);
    await load(keeps, [rec("F1", icici)]);
    expect(await banks(keeps)).toEqual(["ICICI Bank", "HDFC Bank", "Axis Bank"]);
    await load(keeps, [rec("F1", {})]);
    expect(await banks(keeps)).toEqual(["ICICI Bank", "HDFC Bank", "Axis Bank"]);
  });

  it("leaves a firm without the switch as before: one bank, replaced", async () => {
    await load(others, [rec("F1", hdfc), rec("F2", axis)]);
    expect(await banks(others)).toEqual(["HDFC Bank"]);
    await load(others, [rec("F1", icici)]);
    expect(await banks(others)).toEqual(["ICICI Bank"]);
  });
});
