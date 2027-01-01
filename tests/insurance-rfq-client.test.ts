import { describe, expect, it } from "vitest";
import { missingToSend, whatsappMessages, whatsappNumber } from "@/lib/insurance/rfq/client-core";
import { clientMail, type QuoteView, type RfqView } from "@/lib/insurance/rfq/core";
import { filterQuotations, type QuotationRow } from "@/lib/insurance/rfq/quotations-core";

const quote = (insurer: string, premium: number, over: Partial<QuoteView> = {}): QuoteView => ({
  id: insurer, insurer, email: null, status: "quoted", askedAt: null, askedByMail: false, repliedAt: null, plan: null, sumInsured: null, netPremium: null, gst: null, premium,
  covers: [], notes: null, declineReason: null, recommended: false, ...over,
});
const rfq = (over: Partial<RfqView> = {}): RfqView => ({
  id: "r", rfqNo: "RFQ-1", policyType: "motor", nature: "new", sumInsured: null, details: {}, covers: [], notes: null, replyBy: null, sharedAt: null, quotes: [], files: [], schedules: {}, ...over,
});
const labels = (r: RfqView, chosen: Parameters<typeof whatsappMessages>[2] = null) => whatsappMessages(r, "Asha", chosen).map((m) => m.label);

describe("before the mail to insurers", () => {
  it("asks for the first paper where insurers need it", () => {
    expect(missingToSend(rfq({ policyType: "group_health" }))).toContain("Employee census");
    expect(missingToSend(rfq({ policyType: "group_health", files: [{ slot: "pan", documentId: "d", name: "pan.pdf" }] }))).toContain("Employee census");
    expect(missingToSend(rfq({ policyType: "group_health", files: [{ slot: "rc", documentId: "d", name: "list.xlsx" }] }))).toBeNull();
    expect(missingToSend(rfq({ policyType: "general_other", details: { line: "Engineering" } }))).not.toBeNull();
    expect(missingToSend(rfq({ policyType: "general_other" }))).toBeNull();
  });
  it("lets motor and workmen compensation go without one", () => {
    expect(missingToSend(rfq())).toBeNull();
    expect(missingToSend(rfq({ policyType: "workmen_comp" }))).toBeNull();
  });
  it("needs the departure and an age for travel", () => {
    expect(missingToSend(rfq({ policyType: "travel", details: { depart_date: "2027-01-10" } }))).toContain("age");
    expect(missingToSend(rfq({ policyType: "travel", schedules: { travellers: [{ name: "A", age: "40" }] } }))).toContain("departure");
    expect(missingToSend(rfq({ policyType: "travel", details: { depart_date: "2027-01-10" }, schedules: { travellers: [{ name: "A", age: "40" }] } }))).toBeNull();
  });
});

describe("WhatsApp to the client", () => {
  it("offers only the messages that fit where the request stands", () => {
    expect(labels(rfq())).toEqual(["Ask for documents"]);
    expect(labels(rfq({ direct: true }))).toEqual([]);
    expect(labels(rfq({ quotes: [quote("HDFC", 9000)] }))).toEqual(["Quotes are ready"]);
    expect(labels(rfq({ sharedAt: "2026-12-31", quotes: [quote("HDFC", 9000)] }))).toEqual(["Quotes are ready", "Follow up"]);
    expect(labels(rfq({ quotes: [quote("HDFC", 9000)] }), { insurer: "HDFC", premium: 9000 })).toEqual(["Confirm the chosen quote"]);
    expect(labels(rfq({ paymentLink: "https://pay.example/1", quotes: [quote("HDFC", 9000)] }), { insurer: "HDFC", premium: 9000 })).toEqual(["Confirm the chosen quote", "Send the payment link"]);
  });
  it("lists the quotes, cheapest first, leaving out the ones not offered", () => {
    const [m] = whatsappMessages(rfq({ validTill: "2027-01-07", quotes: [quote("ICICI", 12000), quote("HDFC", 9000, { recommended: true }), quote("Digit", 100, { offered: false })] }), "Asha", null);
    expect(m.text.indexOf("HDFC: Rs. 9,000")).toBeLessThan(m.text.indexOf("ICICI: Rs. 12,000"));
    expect(m.text).toContain("We suggest HDFC.");
    expect(m.text).toContain("07-01-2027");
    expect(m.text).not.toContain("Digit");
    expect(m.text).not.toContain("in your email");
  });
  it("writes the number with the country code", () => {
    expect(whatsappNumber("98250 12345")).toBe("919825012345");
    expect(whatsappNumber("+91-98250-12345")).toBe("919825012345");
    expect(whatsappNumber("09825012345")).toBe("919825012345");
    expect(whatsappNumber("12345")).toBeNull();
    expect(whatsappNumber(null)).toBeNull();
  });
});

it("the client's mail says when the insurers' own quotations are attached", () => {
  const v = { rfq: rfq({ quotes: [quote("HDFC", 9000)] }), client: "Asha", firm: "F", sender: "S" };
  expect(clientMail(v).text).toContain("The comparison is attached.");
  expect(clientMail({ ...v, originals: 1 }).text).toContain("with the insurer's own quotation.");
  expect(clientMail({ ...v, originals: 2 }).text).toContain("with the insurers' own quotations.");
});

it("quotations filter by the step the policy waits at", () => {
  const row = (id: string, step?: string) => ({ opportunityId: id, status: "open", stage: "gi_review", client: id, policy: "Motor", options: [], next: step ? { text: "", on: "us", step } : null }) as unknown as QuotationRow;
  const rows = [row("a", "payment"), row("b", "policy"), row("c")];
  expect(filterQuotations(rows, { waits: ["payment"] }, "2026-12-31").map((r) => r.opportunityId)).toEqual(["a"]);
  expect(filterQuotations(rows, {}, "2026-12-31")).toHaveLength(3);
});
