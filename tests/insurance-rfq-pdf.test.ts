/** The RFQ and quotation PDFs (lib/insurance/rfq/pdf): every figure is printed, nobody sees what is not theirs, and nothing is made up. */

import { describe, expect, it } from "vitest";
import { extractText, getDocumentProxy } from "unpdf";
import type { QuoteView, RfqView } from "@/lib/insurance/rfq/core";
import { quotationFileName, quotationPdf, requestDocument, requestFileName, shortInsurer } from "@/lib/insurance/rfq/pdf/documents";
import { EMPTY_PROFILE, PdfProfileSave } from "@/lib/insurance/rfq/pdf/profile-core";

const firm = { name: "Demo Assurance", address: "Station Road\nAnand 388001", phone: "90000 00000", email: "hello@demo.test", logo: null, team: [{ name: "Person One", role: "Sales Support", phone: "90000 00001", email: "" }] };
const client = { name: "Asha Demo", mobile: "9000000001", email: null }, today = "2026-12-31";
const quote = (o: Partial<QuoteView>): QuoteView => ({ id: "q", insurer: "A", email: null, status: "quoted", askedAt: null, askedByMail: false, repliedAt: null, plan: null, sumInsured: null, netPremium: null, gst: null, premium: 100, covers: [], notes: null, declineReason: null, recommended: false, ...o });
const rfq = (o: Partial<RfqView> = {}): RfqView => ({ id: "r", rfqNo: "RFQ-2627-0001", policyType: "motor", nature: "renewal", sumInsured: null, details: {}, covers: [], notes: null, replyBy: null, sharedAt: null, quotes: [], ...o });
async function read(pdf: Buffer) {
  const doc = await getDocumentProxy(new Uint8Array(pdf)), { text } = await extractText(doc, { mergePages: false });
  return { pages: text.length, text: text.join(" ").replace(/\s+/g, " ") };
}
const motor = rfq({
  covers: ["Zero Depreciation"], replyBy: "2027-01-05",
  details: { cover_type: "Package (Comprehensive)", reg_no: "GJ01AB1234", make: "Hyundai", model: "Creta", ncb: "35%", prev_insurer: "ICICI Lombard", prev_expiry: "2027-01-10", idv: "900000", nominee_name: "Nominee Person", financier: "Demo Bank" },
  quotes: [quote({ insurer: "ICICI Lombard", premium: 18500, terms: { idv: "890000" } }), quote({ insurer: "Tata AIG", premium: 19200, recommended: true, covers: ["Zero Depreciation"] })],
});

describe("the request to insurers", () => {
  it("prints what is asked, and leaves out the nominee and the bank", async () => {
    const { text } = await read(await requestDocument({ rfq: motor, client, firm, today }));
    for (const t of ["REQUEST FOR QUOTATION", "RFQ-2627-0001", "31 Dec 2026", "Asha Demo", "Hyundai Creta", "₹ 9,00,000", "PREVIOUS POLICY & NCB", "10-01-2027", "Zero Depreciation", "by 05-01-2027", "For Demo Assurance"]) expect(text).toContain(t);
    expect(text).not.toMatch(/Nominee Person|Demo Bank|Tata/);
  });
  it("names only the insurer a copy is for", async () => {
    const { text } = await read(await requestDocument({ rfq: motor, client, firm, today, insurers: [{ insurer: "Tata AIG", email: "q@tata.test" }], papers: ["RC book copy"] }));
    expect(text).toContain("q@tata.test");
    expect(text).toContain("RC book copy");
    expect(text.match(/ICICI Lombard/g)).toHaveLength(1);
  });
  it("adds a long schedule up, with its headings on every page", async () => {
    const wages = Array.from({ length: 80 }, () => ({ cat: "Skilled", count: "10", wages: "18000" }));
    const { text, pages } = await read(await requestDocument({ rfq: rfq({ policyType: "workmen_comp", nature: "new", schedules: { wage_cats: wages } }), client, firm, today }));
    expect(pages).toBeGreaterThan(2);
    expect(text.match(/CATEGORY WAGES/g)!.length).toBeGreaterThan(1);
    expect(text).toContain("monthly wage roll of ₹ 1,44,00,000 for 800 employees");
  });
});

describe("the quotation to the client", () => {
  it("prints the motor page for a vehicle asked for by RFQ", async () => {
    const { text } = await read(await quotationPdf({ rfq: motor, client, firm, today, approved: "icici lombard" }));
    for (const t of ["MOTOR INSURANCE QUOTATION", "Dear Asha Demo", "GJ01AB1234", "PACKAGE POLICY - QUOTE COMPARISON", "ICICI (RENEWAL) CLIENT APPROVED", "TATA RECOMMENDED", "8,90,000", "9,00,000", "18,500", "19,200", "VALID FOR 7 DAYS", "Person One", "M: 90000 00001"]) expect(text).toContain(t);
    // ICICI's covers were never recorded: that is not a "no".
    expect(text).toContain("Zero Depreciation — YES");
    const said = rfq({ ...motor, quotes: [{ ...motor.quotes[0], covers: ["Engine Protection"] }, motor.quotes[1]] });
    expect((await read(await quotationPdf({ rfq: said, client, firm, today }))).text).toContain("Zero Depreciation NO YES");
  });
  it("prints only the rows somebody gave, and GST as recorded", async () => {
    const r = rfq({ policyType: "health", nature: "new", direct: true, rfqNo: "QT-2627-0001", plan: "Family floater", sumInsured: 1000000, validTill: "2027-01-07", clientNote: "Pay before Friday.", quotes: [quote({ insurer: "Star", premium: 28000, notes: "Private room" }), quote({ insurer: "Care", premium: 25500, plan: "Supreme" })] });
    const a = (await read(await quotationPdf({ rfq: r, client, firm, today }))).text;
    for (const t of ["Insurance Quotation — Family floater", "QT-2627-0001", "HEALTH DESK", "2 OPTIONS COMPARED", "₹ 10,00,000", "₹ 25,500 LOWEST", "Our recommendation: Care — Supreme at ₹ 25,500", "Pay before Friday.", "VALID TILL 07-01-2027", "Private room"]) expect(a).toContain(t);
    expect(a).not.toMatch(/Net premium|GST \(|COVERS INCLUDED|18%/);
    const b = (await read(await quotationPdf({ rfq: { ...r, quotes: [quote({ insurer: "Star", premium: 1180, netPremium: 1000, gst: 180 })] }, client, firm, today }))).text;
    expect(b).toContain("GST (18%) ₹ 180");
  });
  it("prints a direct motor quotation on the general page, with the parts of the premium", async () => {
    const { text } = await read(await quotationPdf({ rfq: { ...motor, direct: true, quotes: [quote({ insurer: "Tata AIG", premium: 12500, terms: { od: "7000", tp: "3500" } })] }, client, firm, today }));
    for (const t of ["Insurance Quotation — Motor", "Own damage ₹ 7,000", "Third party ₹ 3,500", "IDV ₹ 9,00,000"]) expect(text).toContain(t);
  });
  it("copes with ten insurers, a name with no spaces and a script it cannot set", async () => {
    const quotes = Array.from({ length: 10 }, (_, i) => quote({ insurer: `Insurer${i}${"x".repeat(60)}`, premium: 12345678 + i }));
    const { text } = await read(await quotationPdf({ rfq: rfq({ policyType: "fire", quotes }), client: { ...client, name: "આશા Asha\u200b" }, firm, today }));
    expect(text.replace(/ /g, "")).toContain("₹1,23,45,687");
  });
});

describe("names and the setting", () => {
  it("names the files as the desk does", () => {
    expect(requestFileName(motor, "A/B: Demo")).toBe("Motor_Renewal_AB Demo.pdf");
    expect(quotationFileName(motor, "Asha")).toBe("Asha - GJ01AB1234.pdf");
    expect([shortInsurer("Bajaj General Insurance"), shortInsurer("Magma HDI")]).toEqual(["BAJAJ", "MAGMA"]);
  });
  it("saves nothing from a request cut short", () => {
    expect([PdfProfileSave.safeParse(null).success, PdfProfileSave.safeParse({}).success]).toEqual([false, false]);
  });
  it("takes a picture as the logo, and nothing else", () => {
    const ok = (more: object) => PdfProfileSave.safeParse({ ...EMPTY_PROFILE, ...more }).success;
    expect(ok({ logo: "data:image/png;base64,iVBORw0KGgo=" })).toBe(true);
    expect([ok({ logo: "https://x.test/a.png" }), ok({ logo: "data:image/svg+xml;base64,AAAA" }), ok({ team: [{ name: "", role: "", phone: "", email: "" }] })]).toEqual([false, false, false]);
  });
});
