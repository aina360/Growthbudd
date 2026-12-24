/**
 * NSE part 4 (migration 0363): the cart, SIP pause / top-up / step-up,
 * instalment / allotment / pay-out tracking and signed-form uploads — the
 * pure rules and NSE's request and report shapes.
 */
import { describe, expect, it } from "vitest";
import {
  addMonthsIso,
  allotmentFromReport,
  allotmentPayload,
  anyIsoFromNse,
  instalmentDate,
  instalmentFromReport,
  monthsBetween,
  pausePayload,
  payoutFromReport,
  readPauseAnswer,
  readUploadAnswer,
  sipLooksBehind,
  topUpPayload,
  uploadFileName,
  uploadPayload,
  usIsoFromNse,
  validateBasket,
  validatePause,
  validateStepUp,
  validateTopUp,
  validateUpload,
  windows30,
  xsipPayload,
  type TopUpInput,
} from "@/lib/nse/payloads";

describe("dates", () => {
  it("reads NSE's date shapes", () => {
    expect(anyIsoFromNse("01 Apr 2025")).toBe("2025-04-01");
    expect(anyIsoFromNse("2024-04-08")).toBe("2024-04-08");
    expect(anyIsoFromNse("15/09/2024")).toBe("2024-09-15");
    expect(usIsoFromNse("09/15/2024 12:00:00 AM")).toBe("2024-09-15");
    expect(anyIsoFromNse("")).toBeNull();
  });
  it("adds months on the same day, clamped to the month's end", () => {
    expect(addMonthsIso("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsIso("2026-11-10", 2)).toBe("2027-01-10");
    expect(monthsBetween("2026-01-10", "2027-01-10")).toBe(12);
    expect(monthsBetween("2026-01-10", "2027-01-11")).toBeNull();
    expect(instalmentDate("2026-01-10", "MONTHLY", 3)).toBe("2026-03-10");
    expect(instalmentDate("2026-01-10", "WEEKLY", 2)).toBe("2026-01-17");
  });
  it("cuts a long window into NSE's 30-day pieces", () => {
    const w = windows30("2026-01-01", "2026-03-01");
    expect(w[0]).toEqual(["2026-01-01", "2026-01-30"]);
    expect(w[w.length - 1][1]).toBe("2026-03-01");
    expect(w.length).toBe(2);
  });
});

describe("step-up", () => {
  const base = { startDate: "2027-01-10", amount: 5000, frequency: "MONTHLY", installments: 60, mandateLimit: 25000 };
  it("takes a valid annual step-up", () => {
    expect(validateStepUp(base, { amount: 1000, frequency: "annual", startDate: "2028-01-10" })).toEqual([]);
  });
  it("refuses a start off the SIP's day, a short run, and a breach of the mandate", () => {
    expect(validateStepUp(base, { amount: 1000, frequency: "annual", startDate: "2028-01-11" }).join(" ")).toMatch(/own day/);
    expect(validateStepUp(base, { amount: 1000, frequency: "annual", startDate: "2028-01-10", endDate: "2029-01-10" }).join(" ")).toMatch(/more than 12 months/);
    expect(validateStepUp(base, { amount: 20000, frequency: "annual", startDate: "2028-01-10" }).join(" ")).toMatch(/mandate/);
  });
  it("fills the XSIP step-up fields", () => {
    const p = xsipPayload({
      clientCode: "C1",
      schemeCode: "S1",
      amount: 5000,
      frequency: "MONTHLY",
      startDate: "2027-01-10",
      installments: 60,
      mandateId: "123",
      firstOrderToday: false,
      folioNo: null,
      euin: null,
      stepUp: { amount: 1000, frequency: "annual", startDate: "2028-01-10" },
    } as Parameters<typeof xsipPayload>[0]) as unknown as { reg_data: Array<Record<string, string>> };
    const r = p.reg_data[0];
    expect(r.step_up_required).toBe("Y");
    expect(r.step_up_start_date).toBe("10/01/2028");
    expect(String(r.step_up_frequency).toLowerCase()).toMatch(/annual/);
  });
});

describe("top-up", () => {
  const x: TopUpInput = { clientCode: "C1", regNo: "R1", instalmentAmount: 5000, amount: 500, startDate: "2027-01-10", endDate: "2029-01-10", mobile: "9999999999", email: null };
  const base = { startDate: "2026-01-10", frequency: "MONTHLY", installments: 60 };
  it("takes whole years on the SIP's day", () => {
    expect(validateTopUp(x, base, "2026-12-17")).toEqual([]);
  });
  it("refuses part years, past dates and no contact", () => {
    expect(validateTopUp({ ...x, endDate: "2028-07-10" }, base, "2026-12-17").join(" ")).toMatch(/whole years/);
    expect(validateTopUp({ ...x, startDate: "2026-12-10", endDate: "2027-12-10" }, base, "2026-12-17").join(" ")).toMatch(/future/);
    expect(validateTopUp({ ...x, mobile: null }, base, "2026-12-17").join(" ")).toMatch(/mobile or email/);
  });
  it("builds NSE's SIP_TOPUP row", () => {
    const r = topUpPayload(x).reg_data[0];
    expect(r).toMatchObject({ req_type: "XSP", topup_frequency: "ANNUALLY", start_date: "10/01/2027", end_date: "10/01/2029", sip_reg_no: "R1" });
  });
});

describe("pause", () => {
  it("is a future date before the next instalment, never for a daily SIP", () => {
    expect(validatePause("2026-12-20", "2026-12-17", "2027-01-10", "MONTHLY")).toEqual([]);
    expect(validatePause("2026-12-17", "2026-12-17", null, "MONTHLY").join(" ")).toMatch(/future/);
    expect(validatePause("2027-01-12", "2026-12-17", "2027-01-10", "MONTHLY").join(" ")).toMatch(/before the next/);
    expect(validatePause("2026-12-20", "2026-12-17", null, "DAILY").join(" ")).toMatch(/daily/);
  });
  it("builds and reads XSIP_PAUSE", () => {
    expect(pausePayload("R1", "2026-12-20", true, "travel").pause_data[0]).toEqual({ sip_reg_no: "R1", effective_date: "20/12/2026", pause_flag: "Y", remarks: "travel" });
    expect(readPauseAnswer({ pause_data: [{ pause_status: "SUCCESS" }] })).toEqual({ success: true, remark: null });
    expect(readPauseAnswer({ pause_data: [{ pause_status: "FAILED", pause_remark: "late" }] })).toEqual({ success: false, remark: "late" });
    expect(readPauseAnswer({})).toBeNull();
  });
});

describe("tracking reports", () => {
  it("reads an instalment row", () => {
    expect(
      instalmentFromReport({ sip_reg_number: "R1", due_date: "10 Jan 2027", prev_paid_date: "10 Dec 2026", no_of_installments_paid: "3", total_installment_amt_paid: "15,000" })
    ).toEqual({ regNo: "R1", nextDue: "2027-01-10", paid: 3, amountPaid: 15000, lastPaid: "2026-12-10" });
  });
  it("reads an allotment, skipping invalid and empty ones", () => {
    expect(allotmentFromReport({ orderno: "9", allottedqty: "12.345", allottednav: "40.5", allotmentamt: "500", reportdate: "2024-04-08", foliono: "F1", validflag: "Y" })).toMatchObject({
      orderNo: "9",
      units: 12.345,
      on: "2024-04-08",
      folio: "F1",
    });
    expect(allotmentFromReport({ orderno: "9", allottedqty: "0" })).toBeNull();
    expect(allotmentFromReport({ orderno: "9", allottedqty: "5", validflag: "N" })).toBeNull();
    expect(allotmentPayload(["1", "2"], "2026-12-01", "2026-12-17")).toMatchObject({ order_ids: "1,2", from_date: "01-12-2026", to_date: "17-12-2026" });
  });
  it("reads a pay-out with the month first", () => {
    expect(payoutFromReport({ order_id: "7", allotted_amount: "1000", funds_payout_date: "09/15/2024 12:00:00 AM", funds_payout_status: "PAID" })).toMatchObject({ orderId: "7", amount: 1000, on: "2024-09-15" });
  });
  it("flags a SIP with nothing paid well past its due date", () => {
    const o = { kind: "xsip", status: "accepted", startDate: "2026-10-10", frequency: "MONTHLY", lastPaidDate: "2026-10-10", pausedFrom: null, trackedAt: "x" };
    expect(sipLooksBehind(o, "2026-11-15")).toBe(false);
    expect(sipLooksBehind(o, "2026-11-20")).toBe(true);
    expect(sipLooksBehind({ ...o, pausedFrom: "2026-11-01" }, "2026-12-20")).toBe(false);
    expect(sipLooksBehind({ ...o, trackedAt: null }, "2026-12-20")).toBe(false);
  });
});

describe("signed forms", () => {
  it("names the file within NSE's limit", () => {
    const n = uploadFileName("mandate", "ABCDEFGHIJ", "pdf", "2026-12-17");
    expect(n.length).toBeLessThanOrEqual(30);
    expect(n.endsWith(".pdf")).toBe(true);
    expect(n).toMatch(/^[A-Za-z0-9_]+\.pdf$/);
  });
  it("checks the type, size and what each form needs", () => {
    const aof = { kind: "aof" as const, clientCode: "C1", ext: "pdf", base64: "x" };
    expect(validateUpload(aof, 1000)).toEqual([]);
    expect(validateUpload({ ...aof, ext: "docx" }, 1000).join(" ")).toMatch(/JPG/);
    expect(validateUpload(aof, 6 * 1024 * 1024).join(" ")).toMatch(/2 MB/);
    expect(validateUpload({ kind: "fatca", clientCode: "C1", pan: "ABCPE1234F", ext: "pdf", base64: "x" }, 10).join(" ")).toMatch(/non-individual/);
    expect(validateUpload({ kind: "fatca", clientCode: "C1", pan: "ABCHE1234F", ext: "pdf", base64: "x" }, 10)).toEqual([]);
    expect(validateUpload({ kind: "mandate", clientCode: "C1", mandateId: "", ext: "jpg", base64: "x" }, 10).join(" ")).toMatch(/mandate/);
  });
  it("builds each upload's body and reads NSE's answer", () => {
    expect(uploadPayload({ kind: "cheque", clientCode: "C1", accountNo: "123", ifsc: "HDFC0000001", accountType: "", ext: "jpg", base64: "b" }, "f.jpg")).toMatchObject({ account_type: "SB", account_no: "123" });
    expect(uploadPayload({ kind: "aof", clientCode: "C1", ext: "pdf", base64: "b" }, "f.pdf")).toMatchObject({ document_type: "NRM" });
    expect(readUploadAnswer({ status: "100", message: "ok" })).toEqual({ success: true, remark: "ok" });
    expect(readUploadAnswer({ status: "101", message: "bad" })).toEqual({ success: false, remark: "bad" });
    expect(readUploadAnswer(null)).toBeNull();
  });
});

describe("cart", () => {
  const o = (x: Partial<{ clientCode: string; kind: string; exchangeRef: string | null; amount: number | null }> = {}) => ({ clientCode: "C1", kind: "purchase", exchangeRef: "1", amount: 5000, ...x });
  it("pays several purchases of one client together", () => {
    expect(validateBasket([o(), o({ exchangeRef: "2" })], "NETBANKING", null)).toEqual([]);
  });
  it("refuses mixed clients, non-purchases and a mandate below the largest order", () => {
    expect(validateBasket([o(), o({ clientCode: "C2" })], "NETBANKING", null).join(" ")).toMatch(/same client/);
    expect(validateBasket([o({ kind: "xsip" })], "NETBANKING", null).join(" ")).toMatch(/purchases/);
    // NSE compares the limit with each order, not with the basket.
    expect(validateBasket([o(), o()], "MANDATE", 8000)).toEqual([]);
    expect(validateBasket([o(), o()], "MANDATE", 4000).join(" ")).toMatch(/limit/);
    expect(validateBasket([], "UPI", null)).toEqual(["Pick at least one order."]);
  });
});
