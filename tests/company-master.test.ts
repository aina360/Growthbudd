/** Company Master's rules that need no database. */
import { describe, expect, it } from "vitest";
import { CompanyBody, CompanyWithPeopleBody, PeopleBody, firstProblem, MoveBody, NoteBody, PersonBody, mobileKey, personLabel, webAddress } from "@/lib/company-master/entry";
import { MeetingCreateBody } from "@/lib/review-meetings/create";

const uuid = "11111111-1111-4111-8111-111111111111";

describe("company master entry", () => {
  it("needs a type and a name, and tidies the rest", () => {
    expect(CompanyBody.safeParse({ companyType: "insurance", name: " " }).success).toBe(false);
    expect(CompanyBody.safeParse({ companyType: "nbfc", name: "HDFC" }).success).toBe(false);
    const c = CompanyBody.parse({ companyType: "amc", name: "  HDFC   Mutual Fund ", email: " A@HDFC.in ", city: "", website: "hdfcfund.com" });
    expect(c).toMatchObject({ name: "HDFC Mutual Fund", email: "a@hdfc.in", city: null, status: "active", website: "https://hdfcfund.com/" });
  });

  it("only takes a web address as a website", () => {
    expect(webAddress("javascript:alert(1)")).toBeNull();
    expect(webAddress("not a site")).toBeNull();
    expect(webAddress("http://portal.bank.co.in/x")).toBe("http://portal.bank.co.in/x");
    expect(CompanyBody.safeParse({ companyType: "bank", name: "A Bank", website: "javascript:alert(1)" }).success).toBe(false);
  });

  it("checks an employee and a change of company", () => {
    expect(PersonBody.safeParse({ companyId: uuid, name: "Raj Shah", email: "bad" }).success).toBe(false);
    expect(PersonBody.safeParse({ name: "Raj Shah" }).success).toBe(false);
    expect(MoveBody.safeParse({ companyId: uuid, movedOn: "2026-02-30" }).success).toBe(false);
    expect(MoveBody.safeParse({ companyId: uuid, movedOn: "" }).success).toBe(false);
    expect(MoveBody.parse({ companyId: uuid, movedOn: "2026-12-01", branch: "  Ahmedabad " })).toMatchObject({ branch: "Ahmedabad", designation: null });
    expect(NoteBody.safeParse({ body: "  " }).success).toBe(false);
  });

  it("takes several employees at once and says which one is wrong", () => {
    const company = { companyType: "bank", name: "Axis Bank" };
    expect(CompanyWithPeopleBody.parse(company).people).toEqual([]);
    const two = [{ name: "Raj Shah", mobile: "9876543210" }, { name: "Meera Desai" }];
    expect(CompanyWithPeopleBody.parse({ ...company, people: two }).people).toHaveLength(2);
    const bad = CompanyWithPeopleBody.safeParse({ ...company, people: [two[0], { name: "", designation: "RM" }] });
    expect(bad.success ? "" : firstProblem(bad.error)).toBe("Employee 2: Employee name is required.");
    // A blank block above is not sent, so the message still names the block on screen.
    expect(bad.success ? "" : firstProblem(bad.error, [1, 3])).toBe("Employee 3: Employee name is required.");
    expect(PeopleBody.safeParse({ companyId: uuid, people: [] }).success).toBe(false);
  });

  it("names a person and compares mobiles however written", () => {
    expect(personLabel("Raj Shah", "HDFC Mutual Fund")).toBe("Raj Shah (HDFC Mutual Fund)");
    expect(mobileKey("+91 98765-43210")).toBe(mobileKey("9876543210"));
  });

  it("links a meeting to an employee only as a meeting with someone else", () => {
    const base = { meetingType: "other", meetingDate: "2026-12-30T05:00:00.000Z", meetingMode: "office" };
    expect(MeetingCreateBody.safeParse({ ...base, withName: "Raj Shah", companyContactId: uuid }).success).toBe(true);
    expect(MeetingCreateBody.safeParse({ ...base, investorId: uuid, companyContactId: uuid }).success).toBe(false);
  });
});
