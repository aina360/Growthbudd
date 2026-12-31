/** The RFQ form's catalog: what each policy type asks, its tables and what they come to (lib/insurance/rfq/form.ts). */
import { describe, expect, it } from "vitest";
import { askedSections, categoryOf, cleanSchedules, coversFor, papersFor, productOfType, quoteTermsFor, RFQ_CATEGORIES, riskOf, scheduleSum, sectionsFor, tablesFor } from "@/lib/insurance/rfq/form";
import { requestGroups, type RfqView } from "@/lib/insurance/rfq/core";
import { RfqCreate, RfqSave } from "@/lib/insurance/rfq/input";
import { splitMakeModel } from "@/lib/insurance/rfq/renewal-core";

const titles = (...a: Parameters<typeof askedSections>) => askedSections(...a).map((s) => s.title);
const keys = (...a: Parameters<typeof askedSections>) => askedSections(...a).flatMap((s) => s.fields.map((f) => f.key));

describe("the RFQ form", () => {
  it("is whole for every category", () => {
    for (const c of RFQ_CATEGORIES) {
      expect(categoryOf(c.type, c.line), c.value).toBe(c.value);
      expect(papersFor(c.type).map((p) => p.slot)).toEqual(["rc", "aadhaar", "pan", "gst", "prev", "other"]);
      expect(["life_insurance", "health_insurance", "general_insurance"]).toContain(productOfType(c.type));
      expect(new Set(tablesFor(c.type).map((t) => t.key)).size).toBe(tablesFor(c.type).length);
      expect(new Set(quoteTermsFor(c.type).map((t) => t.key)).size).toBe(quoteTermsFor(c.type).length);
      expect(sectionsFor(c.type).length).toBeGreaterThan(0);
    }
    expect(coversFor("general_other", "Engineering")).toContain("Terrorism");
  });
  it("asks about the previous policy only when there is one", () => {
    expect(titles("motor", "new", {}, {})).not.toContain("Previous policy and claims");
    expect(titles("motor", "renewal", {}, {})).toContain("Previous policy and claims");
    expect(titles("motor", "new", { prev_insurer: "Bajaj" }, {})).toContain("Previous policy and claims");
  });
  it("asks a follow-up only when the first answer calls for it", () => {
    expect([keys("motor", "new", {}, {}).includes("financier"), keys("motor", "new", { hypothecation: "Yes" }, {}).includes("financier")]).toEqual([false, true]);
    expect([titles("general_other", "new", { line: "Liability" }, {}), titles("general_other", "new", { line: "Engineering" }, {})].map((t) => [t.includes("Liability"), t.includes("Project")])).toEqual([[true, false], [false, true]]);
  });
  it("shows an answer typed on the old form, and does not ask it again", () => {
    expect([keys("motor", "new", {}, {}).includes("make_model"), keys("motor", "new", { make_model: "Swift" }, {}).includes("make_model")]).toEqual([false, true]);
  });
  it("keeps this type's tables only, and adds them up", () => {
    const s = cleanSchedules("fire", { asset_schedule: [{ asset: "Building", si: "500000", x: "1" }, { asset: "", si: "" }, { asset: "Stock / Inventory", si: "250000" }], wage_cats: [{ cat: "a" }] });
    expect(s).toEqual({ asset_schedule: [{ asset: "Building", si: "500000" }, { asset: "Stock / Inventory", si: "250000" }] });
    expect(scheduleSum(s)).toBe(750000);
    expect(scheduleSum({ member_cats: [{ count: "10", csi: "100000" }] })).toBe(1000000);
    expect(cleanSchedules("fire", "nonsense")).toEqual({});
  });
  it("names the risk in one line", () => {
    expect(riskOf("motor", { make: "Maruti", model: "Swift", reg_no: "GJ06AB1" })).toBe("Maruti Swift (GJ06AB1)");
    expect([riskOf("motor", {}), riskOf("fire", { trade: "Textile" }), riskOf("general_other", { requirement: "Dairy plant" })]).toEqual([null, "Textile", "Dairy plant"]);
  });
  it("prints the tables on the request, never the team's notes", () => {
    const r = { id: "r", rfqNo: "R1", policyType: "workmen_comp", nature: "new", sumInsured: null, details: { trade: "Textile" }, schedules: { wage_cats: [{ cat: "Skilled", count: "10", wages: "15000" }] }, covers: [], notes: "Please hurry", internalNotes: "Secret", replyBy: null, sharedAt: null, quotes: [] } as unknown as RfqView;
    const text = JSON.stringify(requestGroups(r));
    expect(text).toContain("Textile");
    expect(text).toContain("Skilled");
    expect(text).not.toContain("Secret");
  });
  it("splits a make the firm knows from the model", () => {
    expect([splitMakeModel("Swift"), splitMakeModel("")]).toEqual([{ make: "", model: "Swift" }, { make: "", model: "" }]);
  });
});

describe("what the form sends", () => {
  const base = { policyType: "motor", nature: "new", insurers: [{ insurer: "Star", email: "a@x.in, b@x.in" }] };
  it("takes several addresses for one insurer, and an endorsement", () => {
    expect(RfqSave.safeParse({ ...base, nature: "endorsement" }).success).toBe(true);
    expect(RfqSave.safeParse({ ...base, insurers: [{ insurer: "Star", email: "a@x.in, nope" }] }).success).toBe(false);
    expect(RfqSave.safeParse({ ...base, paymentLink: "javascript:alert(1)" }).success).toBe(false);
  });
  it("needs a client, or a person with a mobile", () => {
    const ok = (client: unknown) => RfqCreate.safeParse({ ...base, client }).success;
    expect([ok({ id: crypto.randomUUID() }), ok({ name: "Asha", mobile: "9876543210", email: "" }), ok({ name: "Asha" }), ok(undefined)]).toEqual([true, true, false, false]);
  });
});
