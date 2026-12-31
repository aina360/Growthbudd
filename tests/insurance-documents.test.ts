/** The insurance PDFs: what they say, and that each one draws on one sheet. */
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import type { QuoteView, RfqView } from "@/lib/insurance/rfq/core";
import { askNote, columnNames, comparisonName, gstWords, matrix, motorLines, picks, quotationLines, rateBase, requestName, scheduleTable, workedFrom } from "@/lib/insurance/rfq/documents-core";
import { clientDocument, requestDocument } from "@/lib/insurance/rfq/documents";
import { billSheetDocument } from "@/lib/insurance/pdf/bill-sheet";
import { letterheadOf, MOTOR_POINTS } from "@/lib/insurance/pdf/letterhead";

const FIRM = { displayName: "Sample Assurance", legalName: null, phone: "98000 00000", email: "desk@example.in", logoUrl: null, address: { line1: "F-4, Sample Complex", city: "Anand", state: "Gujarat", pincode: "388001" } };
const head = letterheadOf(FIRM, { team: [{ name: "Asha", role: "Health", phone: "98000 00001", email: "asha@example.in" }] });
const quote = (insurer: string, premium: number, over: Partial<QuoteView> = {}) =>
  ({ id: insurer, insurer, email: null, status: "quoted", plan: null, sumInsured: null, netPremium: Math.round(premium / 1.18), gst: premium - Math.round(premium / 1.18), premium, covers: [], notes: null, recommended: false, ...over }) as QuoteView;
const rfq = (over: Partial<RfqView>) =>
  ({ id: "r", rfqNo: "RFQ-2101", policyType: "motor", nature: "renewal", sumInsured: null, details: {}, covers: [], notes: null, replyBy: "2027-01-05", quotes: [], files: [], schedules: {}, listInsurers: true, ...over }) as RfqView;
const who = { client: "Ramesh Sample", mobile: "98250 00000", email: "client@example.in" };
const said = (parts: ReturnType<typeof askNote>) => parts.map((p) => (typeof p === "string" ? p : p.b)).join("");

const motor = rfq({
  details: { cover_type: "Package (Comprehensive)", reg_no: "GJ23AB1234", make: "Hyundai", model: "Creta", ncb: "35%", idv: "950000", prev_insurer: "HDFC ERGO", prev_expiry: "2027-01-10" }, covers: ["Zero Depreciation", "Engine Protection"],
  quotes: [quote("HDFC ERGO General Insurance", 28450, { covers: ["Zero Depreciation"], terms: { idv: "940000" }, recommended: true }), quote("Tata AIG", 27100)],
});
const wc = rfq({
  policyType: "workmen_comp", nature: "new", covers: ["Medical Extension", "Occupational Disease"], schedules: { wage_cats: [{ cat: "Skilled", count: "20", wages: "18000" }, { cat: "Unskilled", count: "35", wages: "14000" }] },
  quotes: [quote("SBI General", 64000, { terms: { rate: "4.2", basic: "46000", medical: "8237" }, covers: ["Occupational Disease"] }), quote("Bajaj Allianz", 71200, { covers: ["Medical Extension"] })],
});
const health = rfq({ policyType: "health", nature: "port", direct: true, sumInsured: 1_000_000, covers: ["Maternity Cover"], quotes: [quote("Niva Bupa", 28900, { gst: 0, netPremium: 28900, terms: { ped_wait: "3" }, notes: "Good" })] } as Partial<RfqView>);

describe("what the insurance PDFs say", () => {
  it("asks each insurer in the words of its line", () => {
    expect(said(askNote(motor))).toBe("Kindly provide your most competitive quotation for the above risk by 05-01-2027, including IDV, own-damage and third-party premium and the requested add-on covers. Please quote your best terms.");
    expect(said(askNote(wc))).toContain("on the declared monthly wage roll of ₹ 8,50,000 for 55 employees by 05-01-2027");
  });
  it("works the basic premium out from the rate, on the yearly wages", () => {
    expect(rateBase(wc)).toEqual({ label: "yearly wages", amount: 10_200_000 });
    expect(workedFrom(wc, "rate", "4.2‰")).toEqual({ basic: "42840" });
    expect(workedFrom(rfq({ policyType: "fire", sumInsured: 5_000_000 }), "rate", "0.5")).toEqual({ basic: "2500" });
    expect(workedFrom(rfq({ policyType: "group_health", details: { employees: "40" } }), "per_family", "9000")).toEqual({ net: "360000" });
    // Nothing to work from: what is in the field stays.
    expect([workedFrom(wc, "rate", ""), workedFrom(wc, "basic", "5"), workedFrom(rfq({ policyType: "fire" }), "rate", "2"), rateBase(rfq({ policyType: "marine" }))]).toEqual([null, null, null, null]);
  });
  it("totals a schedule, by head where people are counted", () => {
    const t = scheduleTable({ key: "wage_cats", title: "", columns: [{ key: "cat", label: "Category" }, { key: "count", label: "Employees", kind: "number" }, { key: "wages", label: "Wages (₹)", kind: "money" }] } as never, wc.schedules!.wage_cats);
    expect(t.rows[0]).toEqual(["Skilled", "20", "18,000", "3,60,000"]);
    expect(t.total).toEqual(["Total", "55", "", "8,50,000"]);
  });
  it("puts the cheapest first, and never claims a cover nobody recorded", () => {
    const m = matrix(wc), at = (label: string) => m.lines.find((l) => l.label === label);
    expect(m.corner).toBe("Wage roll - ₹ 8,50,000");
    expect(at("Medical extension")?.values).toEqual(["₹ 8,237", "COVER"]);
    expect(at("Occupational Disease")?.values).toEqual(["COVER", "NOT COVER"]);
    expect(at("TOTAL PREMIUM")?.values).toEqual(["₹ 64,000", "₹ 71,200"]);
    const tata = motorLines(motor);
    expect(tata.kind).toBe("PACKAGE");
    expect(tata.lines.find((l) => l.label === "Zero Depreciation")?.values).toEqual(["-", "YES"]);
    expect(tata.lines.find((l) => l.label === "IDV")?.values).toEqual(["9,50,000", "9,40,000"]);
  });
  it("says GST only when every quote carries it", () => {
    expect(gstWords(motor.quotes)).toBe("18% GST");
    expect(gstWords(health.quotes)).toBeNull();
    expect(gstWords([...motor.quotes, ...health.quotes])).toBeNull();
  });
  it("marks our pick, else the cheapest, and the one the client took", () => {
    expect(picks(motorLines(motor).quotes, "tata aig")).toMatchObject({ best: { insurer: "HDFC ERGO General Insurance" }, taken: { insurer: "Tata AIG" } });
    expect(picks(matrix(wc).quotes, null)).toMatchObject({ best: { insurer: "SBI General" }, taken: null });
    expect(quotationLines(health)).toMatchObject({ terms: [{ label: "Sum insured", values: ["₹ 10,00,000"] }, { label: "Pre-existing waiting", values: ["3 years"] }], remarks: { values: ["Good"] } });
  });
  it("keeps two plans of one insurer apart, and names the files as the team does", () => {
    expect(columnNames([quote("HDFC ERGO", 1, { plan: "Optima" }), quote("HDFC ERGO", 2, { plan: "Secure" }), quote("Tata AIG", 3)])).toEqual(["HDFC ERGO, Optima", "HDFC ERGO, Secure", "TATA"]);
    expect(requestName(motor, "Ramesh / Sample")).toBe("Motor_Renewal_Ramesh Sample.pdf");
    expect(comparisonName(motor, "Ramesh Sample")).toBe("Ramesh Sample - GJ23AB1234.pdf");
  });
  it("falls back to the firm's own profile", () => {
    expect(letterheadOf(FIRM, {})).toMatchObject({ name: "Sample Assurance", address: "F-4, Sample Complex, Anand, Gujarat, 388001", phone: "98000 00000", team: [], points: MOTOR_POINTS });
    expect([letterheadOf({ ...FIRM, logoUrl: "/l.png" }, { name: "Other" }).firmLogoUrl, letterheadOf({ ...FIRM, logoUrl: "/l.png" }, {}).firmLogoUrl]).toEqual([null, "/l.png"]);
    expect(letterheadOf(FIRM, { name: "Other", points: ["One"] })).toMatchObject({ name: "Other", points: ["One"], address: "", phone: "", email: "" });
  });
});

describe("the insurance PDFs draw", () => {
  const pages = async (b: Buffer) => (await PDFDocument.load(b)).getPageCount();
  it("each on one page", async () => {
    const v = (r: RfqView, approved: string | null = null) => ({ rfq: r, who, head, approved });
    expect(await pages(await requestDocument(v(motor), true))).toBe(1);
    expect(await pages(await requestDocument(v(wc), false))).toBe(1);
    for (const [r, kind] of [[motor, "comparison"], [wc, "comparison"], [health, "quotation"]] as const) expect(await pages((await clientDocument(v(r, r.quotes[0].insurer), kind)).pdf)).toBe(1);
    expect(await pages(await billSheetDocument(head, { facts: [["Patient", "Sita"]], bills: [{ date: "01-12-2026", no: "1", from: "Hospital", type: "Hospital", amount: 450.5, note: "" }], total: 450.5 }))).toBe(1);
  }, 60_000);
  it("carries a long bill list onto more pages", async () => {
    const bills = Array.from({ length: 80 }, (_, i) => ({ date: "01-12-2026", no: String(i), from: "Chemist", type: "Pharmacy", amount: 10, note: "" }));
    expect(await pages(await billSheetDocument(head, { facts: [], bills, total: 800 }))).toBeGreaterThan(1);
  }, 60_000);
});
