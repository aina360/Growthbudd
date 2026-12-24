/** NSE v1.9.8: the SIP scheme rules, where an order stands, whether a client can transact, and the order form's checks. */
import { describe, expect, it } from "vitest";
import { authState, orderJourney, readLifecycle, type JourneyOrder } from "@/lib/nse/journey";
import { earliestSipStart, nextSipDate, parseSipMaster, sipDates, sipFrequency, sipRuleErrors } from "@/lib/nse/sip-rules";
import { cutOff, instalmentsFor, sipHelp, sipProblem } from "@/lib/nse/order-form";
import { readClientFacts, readiness, uccActive } from "@/lib/nse/readiness-core";
import { UPLOAD_RULES, uploadAccept } from "@/lib/nse/upload-rules";
import { readModifyAnswer, xsipModifyPayload } from "@/lib/nse/payloads";
import { countryCode, stateCode, uccStepOf } from "@/lib/nse/ucc";

const HEAD = "AMC CODE|SCHEME CODE|SIP TRANSACTION MODE|SIP FREQUENCY|SIP DATES|SIP MINIMUM GAP|SIP MAXIMUM GAP|SIP STATUS|SIP MINIMUM INSTALLMENT AMOUNT|SIP MAXIMUM INSTALLMENT AMOUNT|SIP MULTIPLIER AMOUNT|SIP MINIMUM INSTALLMENT NUMBERS|SIP MAXIMUM INSTALLMENT NUMBERS|PAUSE FLAG";
const master = [HEAD, "AX|AXG|P|MONTHLY|1,7,15|7|60|1|500|100000|100|6|1200|Y", "AX|AXG|P|WEEKLY||7|60|1|1000|||6||N", "AX|AXG|D|MONTHLY|1,2,3|7|60|1|100||1|6||", "AX|OLD|P|MONTHLY|1|7|60|0|500||||"].join("\r\n");

describe("SIP scheme rules", () => {
  const rules = parseSipMaster(master);
  it("reads dates, minimum and multiple, and leaves closed SIPs out", () => {
    expect(rules.get("AXG")![0]).toMatchObject({ mode: "P", frequency: "MONTHLY", dates: [1, 7, 15], minAmount: 500, multiple: 100, minInstalments: 6, pause: true });
    expect(rules.has("OLD")).toBe(false);
  });
  it("refuses a file without the columns it needs", () => {
    expect(() => parseSipMaster("A|B\n1|2")).toThrow(/columns/);
    expect(parseSipMaster("").size).toBe(0);
  });
  it("reads frequencies and date lists the ways NSE writes them", () => {
    expect(["Half Yearly", "Yearly", "Quarterly", "Fort nightly"].map(sipFrequency)).toEqual(["SEMI-ANNUAL", "ANNUAL", "QUARTERLY", "FORTNIGHTLY"]);
    expect(sipDates("01-03,10, 45")).toEqual([1, 2, 3, 10]);
  });
  const x = { frequency: "MONTHLY", startDate: "2027-01-07", amount: 1000, installments: 60, physical: true };
  it("says what NSE would refuse, before it is sent", () => {
    const r = rules.get("AXG");
    expect(sipRuleErrors(r, x)).toEqual([]);
    expect(sipRuleErrors(r, { ...x, startDate: "2027-01-08" })[0]).toMatch(/1, 7, 15/);
    expect(sipRuleErrors(r, { ...x, amount: 300 })[0]).toMatch(/minimum/);
    expect(sipRuleErrors(r, { ...x, amount: 1050 })[0]).toMatch(/multiples/);
    expect(sipRuleErrors(r, { ...x, installments: 3 })[0]).toMatch(/at least 6/);
    expect(sipRuleErrors(r, { ...x, frequency: "QUARTERLY" })[0]).toMatch(/no quarterly/);
    expect(sipRuleErrors(null, x)).toEqual([]);
  });
  it("starts late enough for the mandate, on a day the scheme runs", () => {
    expect(earliestSipStart("2026-12-21", { status: "approved", type: "E" }, false)).toBe("2026-12-24");
    expect(earliestSipStart("2026-12-24", { status: "approved", type: "E" }, false)).toBe("2026-12-29");
    expect(earliestSipStart("2026-12-21", { status: "pending", type: "X" }, false)).toBe("2027-01-10");
    expect(earliestSipStart("2026-12-21", null, true)).toBe("2026-12-28");
    expect(nextSipDate("2026-12-24", [1, 7])).toBe("2027-01-01");
  });
  it("fills the form from the rules", () => {
    const h = sipHelp(rules.get("AXG"), { frequency: "MONTHLY", physical: true, today: "2026-12-21", mandate: { status: "approved", type: "E" }, firstOrderToday: false });
    expect(h).toMatchObject({ frequencies: ["MONTHLY", "WEEKLY"], start: "2027-01-01", minAmount: 500 });
    const draft = { frequency: "MONTHLY" as const, startDate: h.start, amount: 1000, installments: 60, mandateLimit: 5000 };
    expect(sipProblem(rules.get("AXG"), draft, h, true)).toBeNull();
    expect(sipProblem(rules.get("AXG"), { ...draft, amount: 6000 }, h, true)).toMatch(/mandate/);
    expect(sipProblem(rules.get("AXG"), { ...draft, startDate: "2026-12-22" }, h, true)).toMatch(/later date/);
    expect(instalmentsFor("MONTHLY", 10)).toBe(120);
    expect(instalmentsFor("WEEKLY", 40)).toBe(1200);
  });
  it("knows NSE's cut-offs in India time", () => {
    const at = (t: string) => new Date(`2026-12-22T${t}:00+05:30`);
    expect(cutOff("purchase", "Axis Bluechip", at("14:00"))).toMatch(/2:30/);
    expect(cutOff("purchase", "Axis Liquid Fund", at("13:30"))).toMatch(/passed/);
    expect(cutOff("redemption", "x", at("14:45"))).toMatch(/3:00/);
    expect(cutOff("purchase", "x", new Date("2026-12-26T10:00:00+05:30"))).toMatch(/next working day/);
    expect(cutOff("xsip", "x", at("10:00"))).toBeNull();
  });
});

describe("where an order stands", () => {
  const now = new Date("2026-12-24T10:00:00+05:30");
  const o: JourneyOrder = { kind: "purchase", status: "placed", exchangeRef: "101", placedAt: "2026-12-24T09:00:00+05:30" };
  const holder = (status: string | null, name = "ASHA") => ({ name, status, at: null });
  const life = (holders: ReturnType<typeof holder>[], x = {}) => ({ holders, payment: { status: null, mode: null, at: null }, reconciled: { status: null, at: null }, refund: null, orderStatus: null, remark: null, readAt: "", ...x });
  const j = (x: Partial<JourneyOrder>) => orderJourney({ ...o, ...x }, now);

  it("asks for the payment first, then the link, then waits for NSE", () => {
    expect(j({})).toMatchObject({ action: "pay", waitingOn: "firm", closed: false });
    expect(j({ paymentStatus: "requested", paymentLink: "https://n" })).toMatchObject({ action: "share_link", waitingOn: "client" });
    expect(j({ paymentStatus: "pending", lifecycle: life([holder("SUCCESS")]) })).toMatchObject({ action: "check_payment", waitingOn: "nse" });
    expect(j({ paymentStatus: "failed", lifecycle: life([holder("SUCCESS")]) })).toMatchObject({ action: "pay", waitingOn: "firm", tone: "danger" });
    expect(j({ paymentStatus: "paid", status: "accepted" })).toMatchObject({ label: "Processing", action: "none" });
    expect(j({ paymentStatus: "paid", status: "accepted", allottedUnits: "10.5" })).toMatchObject({ label: "Done", closed: true });
  });
  it("names the joint holder who has not authorised", () => {
    const l = life([holder("SUCCESS"), holder(null, "RAVI")]);
    expect(authState(l)).toMatchObject({ state: "waiting", pending: ["RAVI"] });
    expect(j({ kind: "redemption", lifecycle: l }).hint).toMatch(/RAVI/);
  });
  it("says when the 48 hours are over, or the client declined", () => {
    expect(j({ kind: "redemption", placedAt: "2026-12-20T09:00:00+05:30" })).toMatchObject({ tone: "danger", action: "check" });
    expect(j({ kind: "redemption", lifecycle: life([holder("REJECTED")]) })).toMatchObject({ label: "Client declined", action: "share_link" });
  });
  it("shows a refund, a rejection and an unanswered order for what they are", () => {
    expect(j({ paymentStatus: "paid", lifecycle: life([holder("SUCCESS")], { refund: { status: "DONE", amount: 5000, on: null } }) })).toMatchObject({ label: "Refunded", closed: true });
    expect(j({ status: "rejected", exchangeRemark: "KYC" })).toMatchObject({ tone: "danger", hint: "KYC", closed: true });
    expect(j({ status: "unknown", exchangeRef: null })).toMatchObject({ action: "check", closed: false });
  });
  it("a SIP runs once accepted, and can be paused", () => {
    expect(j({ kind: "xsip", status: "accepted" })).toMatchObject({ label: "Running", closed: false });
    expect(j({ kind: "xsip", status: "accepted", pausedFrom: "2027-01-01" })).toMatchObject({ label: "Paused" });
  });
  it("reads NSE's lifecycle row, without account numbers", () => {
    const l = readLifecycle({ primary_holder_name: "ASHA", primary_holder_authentication_status: "SUCCESS", payment_status: "-", refund_amount: "1,500", account_no: "123456789" }, "now");
    expect(l).toMatchObject({ holders: [{ name: "ASHA", status: "SUCCESS" }], payment: { status: null }, refund: { amount: 1500 } });
    expect(JSON.stringify(l)).not.toContain("123456789");
  });
});

describe("can the client transact", () => {
  const row = {
    ucc_status: "INACTIVE", primary_holder_name: "ASHA", primary_holder_kyc_status: "REJECTED", primary_holder_kyc_status_remarks: "KYC on hold", first_holder_fatca_exists: "N",
    first_holder_auth_status: "-", bank1_account_no: "12345678901", bank1_name: "HDFC", bank1_status: "REJECTED", bank1_rejection_remarks: "Name mismatch",
  };
  const state = (r: Record<string, unknown>) => Object.fromEntries(readiness(readClientFacts(r)).map((x) => [x.key, x.state]));
  it("says which of the four checks is missing", () => {
    expect(state(row)).toEqual({ auth: "todo", kyc: "problem", fatca: "todo", bank: "problem" });
    expect(readClientFacts(row).banks[0].accountMasked).toBe("XXXX8901");
  });
  it("an active account has passed them", () => {
    const f = readClientFacts({ ucc_status: "ACTIVE", primary_holder_name: "ASHA", bank1_account_no: "12345678901", bank1_status: "ACTIVE" });
    expect(uccActive(f)).toBe(true);
    expect(readiness(f).every((x) => x.state === "done")).toBe(true);
  });
});

describe("codes, uploads and SIP changes", () => {
  it("sends NSE's state and country codes", () => {
    expect(stateCode("Gujarat")).toBeTruthy();
    expect(countryCode("UAE")).toBe("AE");
    expect(countryCode("nowhere")).toBe("");
  });
  it("offers only the files NSE takes for each form", () => {
    expect(uploadAccept("cheque")).not.toContain("pdf");
    expect(uploadAccept("aof")).not.toContain("png");
    expect(UPLOAD_RULES.mandate.maxMb).toBe(5);
  });
  it("changes only the SIP's amount, and asks NSE for the client's OTP", () => {
    const d = xsipModifyPayload({ regNo: "77", amount: 2500, mobile: null, email: "a@b.in", remarks: "x" }).mod_data[0];
    expect(d).toMatchObject({ sys_reg_no: "77", amount: "2500", send_2fa: "Y", euin_number: "" });
    expect(readModifyAnswer({})).toBeNull();
  });
  it("puts a registration mistake on its own step", () => {
    expect(["Nominee 1: enter the address, or use the client's.", "FATCA: enter the place of birth.", "Enter a valid IFSC.", "Pick the state.", "Pick the occupation.", "First holder: enter a valid email."].map(uccStepOf)).toEqual(["nominee", "fatca", "bank", "bank", "client", "client"]);
  });
});
