/**
 * FinFreedom33's Zoho → Aina move (2026-12-23): the pure rules. Fixtures are synthetic records in the
 * shape Zoho's v8 API returns (made-up people and numbers; no real client data).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ZOHO_READ_ONLY_SCOPES, zohoScopesFor } from "@/lib/integrations/zoho/scopes";
import { fieldGroups, linkIds, nextCursor, parseListAnswer, readableFields } from "@/lib/imports/zoho/ff33/pull-core";
import { FF33_CUSTOM_FIELDS, ff33ContactRow, mapFf33Contact, maskAccount } from "@/lib/imports/zoho/ff33/contacts";
import { dealStatus, planFf33Deals } from "@/lib/imports/zoho/ff33/deals";
import {
  ff33LeadRecord, ff33MeetingRow, mapFf33Case, mapFf33Feedback, mapFf33Folio, mapFf33RiskProfile, mapFf33Task, ownerMap, unmatchedOwners, withOwners, wordKey,
} from "@/lib/imports/zoho/ff33/modules";
import { mapLead } from "@/lib/imports/zoho/modules";

const user = (id: string, full_name: string, email: string) => ({ id, full_name, email, status: "active" });
const OWNER = { id: "1000000000001", name: "Priyanka Makwana", email: "priyanka@ff.test" };

describe("read-only: Zoho is never written", () => {
  it("a firm that pulls but does not write back gets READ scopes only", () => {
    const s = zohoScopesFor({ zohoApiPull: true });
    expect(s.split(",")).toEqual(ZOHO_READ_ONLY_SCOPES);
    expect(s).not.toMatch(/ALL|WRITE|CREATE|UPDATE|DELETE/);
  });
  it("every other firm keeps its scopes", () => {
    expect(zohoScopesFor({})).toContain("ZohoCRM.modules.ALL");
    expect(zohoScopesFor({ zohoApiPull: true, zohoWriteBack: true })).toContain("ZohoCRM.modules.ALL");
    expect(zohoScopesFor(null)).toContain("ZohoCRM.modules.ALL");
  });
  it("the pull engine only issues GET requests", () => {
    const src = readFileSync("src/lib/imports/zoho/ff33/engine.ts", "utf8");
    expect(src).not.toMatch(/method:\s*["'](POST|PUT|PATCH|DELETE)/i);
    expect(src).toMatch(/method:\s*"GET"/);
  });
});

describe("pull rules", () => {
  it("reads a wide module in groups of at most 50 fields and drops system noise", () => {
    const meta = [
      ...Array.from({ length: 120 }, (_, i) => ({ api_name: `F${i}`, data_type: "text" })),
      { api_name: "Locked__s" }, { api_name: "Record_Status__s" }, { api_name: "id" }, { api_name: "Record_Image", data_type: "profileimage" },
    ];
    const f = readableFields(meta);
    expect(f).toHaveLength(121);
    expect(f).toContain("Record_Status__s");
    expect(f).not.toContain("Locked__s");
    expect(f).not.toContain("id");
    expect(fieldGroups(f).map((g) => g.length)).toEqual([50, 50, 21]);
  });
  it("walks pages, then field groups, then finishes", () => {
    const page = (more: boolean) => parseListAnswer(200, { data: [{ id: "1" }], info: { more_records: more, next_page_token: more ? "tok" : undefined } });
    expect(nextCursor({ fieldGroup: 0, pageToken: null, pageNo: 0 }, 2, page(true))).toEqual({ fieldGroup: 0, pageToken: "tok", pageNo: 1 });
    expect(nextCursor({ fieldGroup: 0, pageToken: "tok", pageNo: 1 }, 2, page(false))).toEqual({ fieldGroup: 1, pageToken: null, pageNo: 0 });
    expect(nextCursor({ fieldGroup: 1, pageToken: null, pageNo: 0 }, 2, page(false))).toBe("done");
    expect(parseListAnswer(204, null).records).toEqual([]);
  });
  it("finds the client a record hangs on", () => {
    expect(linkIds("Contacts", { id: "7000000000001" })).toEqual({ clientZohoId: "7000000000001", leadZohoId: null });
    expect(linkIds("Deals", { id: "1", Contact_Name: { id: "7000000000009", name: "X" } }).clientZohoId).toBe("7000000000009");
    expect(linkIds("Calls", { id: "1", Who_Id: { id: "7000000000008" } }).clientZohoId).toBe("7000000000008");
  });
});

describe("owners", () => {
  const zoho = [user("1", "SOLANKI RAVI", "ravi.s@gmail.test"), user("2", "Drishti Ahuja", "drishti@ff.test"), user("3", "Drishti Ahuja", "drishti@ff.test"), user("4", "Nobody Here", "n@x.test")];
  const aina = [{ id: "a", name: "Ravi Solanki", email: "ravi@ff.test" }, { id: "b", name: "Drishti Ahuja", email: "drishti@ff.test" }];
  const map = ownerMap(zoho, aina);
  it("matches a name written the other way round", () => {
    expect(wordKey("SOLANKI RAVI")).toBe(wordKey("Ravi Solanki"));
    expect(map.get("1")?.email).toBe("ravi@ff.test");
  });
  it("matches by email, and the deleted duplicate resolves to the same person", () => {
    expect(map.get("2")?.email).toBe("drishti@ff.test");
    expect(map.get("3")?.email).toBe("drishti@ff.test");
  });
  it("leaves an unmatched user as Zoho's name and reports it", () => {
    expect(map.get("4")?.email).toBeNull();
    const rec = withOwners({ Owner: { id: "4", name: "Nobody Here" } }, map) as { Owner: { name: string } };
    expect(rec.Owner.name).toBe("Nobody Here");
    expect(unmatchedOwners([{ Owner: { id: "4", name: "Nobody Here" } }, { Owner: { id: "1" } }], map)).toEqual([{ owner: "Nobody Here", rows: 1 }]);
  });
  it("rewrites a matched owner to the Aina user's email", () => {
    expect((withOwners({ Owner: { id: "1", name: "x" } }, map) as { Owner: { name: string } }).Owner.name).toBe("ravi@ff.test");
  });
});

describe("clients (Contacts)", () => {
  const contact = {
    id: "7000000000101", Owner: OWNER, Full_Name: "Test Client One", Email: "one@client.test", Mobile: "9000000001", Date_of_Birth: "1980-05-17",
    PAN: "ABCDE1234F", Category: "A", Review_Frequency: "Quarterly", KYC_Status: "OK", Living_Status: "Dead", Client_Type: "ARN-144870",
    Bank_Acc_Number: "123456789012", IFSC_Code: "HDFC0001234", Password: "pw-123", Web_Login: "login-1", Individual_AUM_Rs: 250000, SIP_Monthly: 5000,
    GENDER: "Female", TAX_STATUS: "NA", Status: "Won Lead", Family_Owner: { id: "7000000000900", name: "Test Family" },
  };
  const m = mapFf33Contact(ff33ContactRow(contact));
  it("fills the client from Zoho's own fields", () => {
    expect(m.zohoId).toBe("7000000000101");
    expect(m.pan).toBe("ABCDE1234F");
    expect(m.clientCategory).toBe("A");
    expect(m.gender).toBe("F");
  });
  it("keeps the bank account masked, never whole", () => {
    expect(maskAccount("123456789012")).toBe("XXXX9012");
    expect(JSON.stringify(m)).not.toContain("123456789012");
    expect(m.extra?.bankIfsc).toBe("HDFC0001234");
  });
  it("copies Password and Web_Login as plain text custom fields (the owner's choice)", () => {
    expect(m.custom.cf_zoho_password).toBe("pw-123");
    expect(m.custom.cf_zoho_web_login).toBe("login-1");
    expect(FF33_CUSTOM_FIELDS.find((f) => f.column === "Password")?.type).toBe("text");
  });
  it("keeps Zoho's money figures only as labelled snapshot fields", () => {
    expect(m.custom.cf_zoho_snap_aum).toBe("250000");
    expect(FF33_CUSTOM_FIELDS.find((f) => f.key === "cf_zoho_snap_aum")?.label).toMatch(/Zoho snapshot/);
  });
  it("marks KYC OK verified, keeps the firm's client type as a field, and warns about a client Zoho calls Dead", () => {
    expect(m.extra?.kycStatus).toBe("verified");
    expect(m.custom.cf_zoho_client_type).toBe("ARN-144870");
    expect(m.warnings.join(" ")).toMatch(/deceased/);
  });
  it("a review frequency Aina has no word for is kept as text", () => {
    const odd = mapFf33Contact(ff33ContactRow({ ...contact, Review_Frequency: "I will contact you when needed" }));
    expect(odd.custom.cf_zoho_review_type).toBe("I will contact you when needed");
  });
  it("every Zoho column the mapping reads has a custom field or a client column (nothing is dropped)", () => {
    const columns = new Set(FF33_CUSTOM_FIELDS.map((f) => f.column));
    for (const c of ["Password", "Web_Login", "Unique_ID", "DP_NAME", "DP_ID", "Sub_Owner", "Status", "Client_Type", "Living_Status", "NACH_Limit", "Individual_AUM_Rs", "SIP_Monthly", "Total_Portfolio_XIRR"]) {
      expect(columns.has(c)).toBe(true);
    }
  });
});

describe("leads", () => {
  it("maps FinFreedom33's lead statuses, including the ones We Care did not have", () => {
    const stage = (s: string) => mapLead(ff33LeadRecord({ id: "8000000000001", Full_Name: "Lead", Lead_Status: s, Owner: OWNER })).stage;
    expect(stage("Meeting Schedule")).toBe("meeting_scheduled");
    expect(stage("Qualified for Follow Up")).toBe("follow_up");
    expect(stage("Document Pending")).toBe("documents_pending");
    expect(stage("Call Done")).toBe("call_done");
    expect(stage("CAN Activated")).toBe("ucc_activated");
    expect(stage("Mandate Created")).toBe("mandate_create");
    expect(stage("Ready for Transaction")).toBe("make_transaction");
  });
  it("keeps the mandate and sales-pitch facts in the lead's notes, and the referring client", () => {
    const m = mapLead(ff33LeadRecord({ id: "8", Full_Name: "L", Sales_Pitch: "SIP first", Mandate_Amount: 15000, Referral: { id: "7000000000101", name: "Test Client One" } }));
    expect(m.notes).toMatch(/Sales pitch: SIP first/);
    expect(m.notes).toMatch(/Mandate amount: 15000/);
    expect(m.referrerZohoId).toBe("7000000000101");
  });
});

describe("tasks, meetings", () => {
  it("maps a task, and finds the client of a task about a Deal", () => {
    const t = mapFf33Task(
      { id: "9000000000001", Subject: "Call back", Status: "Waiting for input", Priority: "Highest", Due_Date: "2026-12-30", Owner: OWNER, What_Id: { id: "5000000000001", name: "Deal 1", module: { api_name: "Deals" } } },
      { dealClient: new Map([["5000000000001", "7000000000101"]]) },
    );
    expect(t.status).toBe("in_progress");
    expect(t.priority).toBe("high");
    expect(t.clientZohoId).toBe("7000000000101");
    expect(t.meta.zohoTask).toBe("Task 9000000000001");
    expect(mapFf33Task({ id: "9000000000002", Subject: "x", Status: "Deferred" }).status).toBe("cancelled");
  });
  it("makes a meeting row with the lead as Related To", () => {
    const row = ff33MeetingRow({ id: "6000000000001", Event_Title: "Review", Start_DateTime: "2026-12-01T10:00:00+05:30", End_DateTime: "2026-12-01T11:00:00+05:30", Owner: OWNER, What_Id: { id: "8000000000001", name: "Lead" }, Meeting_Status: "Held", Venue: "Office" });
    expect(row["Related To.id"]).toBe("8000000000001");
    expect(row["Meeting Status"]).toBe("Held");
    expect(row.Location).toBe("Office");
  });
});

describe("Deals → Business Entries", () => {
  it("counts only approved and reconciled Deals; rejected never counts; the rest wait as drafts", () => {
    expect(dealStatus("Trx Approved", "Accepted")).toBe("confirmed");
    expect(dealStatus("Trx Reconciled and Updated", "")).toBe("confirmed");
    expect(dealStatus("Trx Rejected", "")).toBe("cancelled");
    expect(dealStatus("Trx Approved", "Rejected")).toBe("cancelled");
    for (const s of ["Trx Link", "Trx Retrigger", "Proposal Stage", "Positive Case", ""]) expect(dealStatus(s, "")).toBe("draft");
  });
  const deal = {
    id: "5000000000001", Deal_Name: "Test Deal", Stage: "Trx Approved", Owner: OWNER, Contact_Name: { id: "7000000000101", name: "Test Client One" }, Unit_Trx_Date: "2026-11-20",
    Transaction_Flow: [
      { Scheme_Name: { id: "1", name: "Some Equity Fund - Regular - Growth" }, Amount: 50000, Type: "Purchase", Transaction_Type: "Equity", Status: "Completed" },
      { Scheme_Name: { id: "2", name: "Some Liquid Fund - Regular - Growth" }, Amount: 5000, Type: "SIP Add", Transaction_Type: "Liquid" },
      { Scheme_Name: { id: "3", name: "Old Fund" }, Amount: 1000, Type: "COB" },
    ],
  };
  const plan = planFf33Deals([deal, { id: "5000000000002", Stage: "Enquiry" }, { id: "5000000000003", Stage: "Trx Rejected", Trx_Type1: "Fresh Purchase", Amount: 20000, Closing_Date: "2026-10-01", Contact_Name: { id: "7000000000101" } }]);
  it("makes one entry per Deal, keyed MFT-FF-<id>, with one line per subform row", () => {
    const e = plan.entries[0];
    expect(e.mft).toBe("MFT-FF-5000000000001");
    expect(e.notes.startsWith("Zoho MFT-FF-5000000000001")).toBe(true);
    expect(e.status).toBe("confirmed");
    expect(e.businessDate).toBe("2026-11-20");
    expect(e.lines.map((l) => l.txnType)).toEqual(["lumpsum", "sip", "lumpsum"]);
    expect(e.lines[0].assetClass).toBe("equity");
    expect(e.lines[1].frequency).toBe("monthly");
    expect(e.lines[2].typeLabel).toBe("Broker Code Change in Our Code");
    expect(e.lines[2].rtaNotApplicable).toBeTruthy();
  });
  it("a Deal with no subform uses its own type and amount; a rejected one is cancelled", () => {
    const e = plan.entries[1];
    expect(e.status).toBe("cancelled");
    expect(e.lines[0]).toMatchObject({ txnType: "lumpsum", amount: 20000 });
  });
  it("lists a Deal with no transaction as not brought in, with the reason", () => {
    expect(plan.skipped).toHaveLength(1);
    expect(plan.skipped[0].reason).toMatch(/No transaction/);
    expect(plan.entries).toHaveLength(2);
  });
});

describe("risk profiles, cases, feedbacks, folios", () => {
  it("risk profile: the category is Zoho's own, Very Aggressive included", () => {
    const m = mapFf33RiskProfile({ id: "4000000000001", Client: { id: "7000000000101", name: "C" }, Risk_Categorisation: "Very Aggressive", Risk_Assessment_Score: 38, What_is_your_employment_status: "Salaried", Created_Time: "2025-01-02T10:00:00+05:30" });
    expect(m.category).toBe("very_aggressive");
    expect(m.score).toBe(38);
    expect(m.responses[0]).toMatchObject({ key: "employment", answer: "Salaried" });
    expect(mapFf33RiskProfile({ id: "1", Risk_Categorisation: "Odd" }).category).toBeNull();
  });
  it("case → service request keeps every field in the description", () => {
    const c = mapFf33Case({ id: "3000000000001", Case_Number: "1001", Subject: "Statement", Status: "Closed", Priority: "High", Case_Origin: "Email", Related_To: { id: "7000000000101", name: "C" }, Solution: "Sent", Internal_Comments: "ok" });
    expect(c.ticketNo).toBe("ZC-1001");
    expect(c.status).toBe("closed");
    expect(c.channel).toBe("email");
    expect(c.description).toMatch(/Solution: Sent/);
  });
  it("feedback: the recommend answer is the NPS, satisfaction words become scores", () => {
    const f = mapFf33Feedback({
      id: "2000000000001", Client_Name: { id: "7000000000101", name: "C" }, How_likely_are_you_to_recommend_our_services_to_yo: "9",
      Responsiveness_of_RM: "Very Satisfied", Overall_Satisfaction: "Neutral", Additional_Comments_Suggestions: "Good", Feedback_Date: "2026-11-01",
    });
    expect(f.nps).toBe(9);
    expect(f.answers).toEqual(expect.arrayContaining([{ key: "responsiveness", label: "Responsiveness", score: 5 }, { key: "overall", label: "Overall satisfaction", score: 3 }]));
  });
  it("folio: Zoho's units and values go to the snapshot, never to the schemes", () => {
    const f = mapFf33Folio({ id: "1000000000001", Name: "12345678", Client_Name: { id: "7000000000101", name: "C" }, Scheme_Name: { id: "9", name: "Some Fund - Regular - Growth" }, Units: 100.5, Current_Value: 123456, Unrealised_CAGR: 12.3 });
    expect(f.folioNumber).toBe("12345678");
    expect(f.snapshot).toMatchObject({ units: 100.5, currentValue: 123456, scheme: "Some Fund - Regular - Growth" });
    expect(Object.keys(f)).not.toContain("schemes");
  });
});
