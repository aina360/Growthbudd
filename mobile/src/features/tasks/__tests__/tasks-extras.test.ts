/**
 * Task collaborators (CRM 0301), editing your own comment (3b535e65), several
 * attachments (341dc3db) and the request table (ddb7893c).
 */
jest.mock("../../../api/client", () => ({ api: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), del: jest.fn(), upload: jest.fn() } }));

import { cleanCollaborators, MAX_COLLABORATORS } from "../collaborators";
import { canEditComment, keptMentions, wasEdited } from "../comment-edit";
import { addPickedFiles, fileSize, TASK_FILES_MAX, uploadSummary, uploadTaskFiles, type PickedFile } from "../attachments";
import { changeLineRequest, emptyLine, keepLinesForCategory, lineNum, reassignToMembers, tableLines, type FamilyMember } from "../line-values";
import { checklistForLines, taskTypeForLines, titleForLines, totalOfLines, channelOfLines, MULTI_FINANCIAL } from "../request-lines";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("collaborators", () => {
  it("are each person once and never the assignee", () => {
    expect(cleanCollaborators([A, B, A], A)).toEqual([B]);
    expect(MAX_COLLABORATORS).toBe(10);
  });
});

describe("editing your own comment", () => {
  const team = [{ id: A, name: "Ravi Shah" }, { id: B, name: "Meena" }];
  it("keeps the earlier mentions still named, and ones it cannot check", () => {
    expect(keptMentions([A, B], "Thanks @Ravi Shah", team)).toEqual([A]);
    expect(keptMentions(["c-unknown"], "no names", team)).toEqual(["c-unknown"]);
    expect(keptMentions(null, "x", team)).toEqual([]);
  });
  it("is marked edited only when updatedAt moved", () => {
    expect(wasEdited({ createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.400Z" })).toBe(false);
    expect(wasEdited({ createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T11:00:00.000Z" })).toBe(true);
    expect(wasEdited({ createdAt: "2026-12-01T10:00:00.000Z" })).toBe(false);
  });
  it("is the author's alone", () => {
    expect(canEditComment({ authorId: A }, A)).toBe(true);
    expect(canEditComment({ authorId: A }, B)).toBe(false);
    expect(canEditComment({ authorId: A }, null)).toBe(false);
  });
});

describe("attachments", () => {
  const f = (name: string, size = 1000): PickedFile => ({ uri: `file:///${name}`, name, mime: "application/pdf", size });
  it("adds each file once, none over 25 MB, at most 20", () => {
    const r = addPickedFiles([f("a.pdf")], [f("a.pdf"), f("b.pdf"), f("big.pdf", 26 * 1024 * 1024)]);
    expect(r.files.map((x) => x.name)).toEqual(["a.pdf", "b.pdf"]);
    expect(r.skipped).toEqual(["big.pdf (over 25 MB)"]);
    const many = Array.from({ length: TASK_FILES_MAX + 2 }, (_, i) => f(`${i}.pdf`));
    const capped = addPickedFiles([], many);
    expect(capped.files).toHaveLength(TASK_FILES_MAX);
    expect(capped.skipped).toHaveLength(2);
  });
  it("uploads every file on its own, so one failure never loses the others", async () => {
    const sent: string[] = [];
    const r = await uploadTaskFiles("t1", [f("a.pdf"), f("bad.pdf"), f("c.pdf")], async (_id, file) => {
      sent.push(file.name);
      if (file.name === "bad.pdf") throw new Error("file exceeds 25 MB");
      return { attachment: { id: file.name } };
    });
    expect(sent.sort()).toEqual(["a.pdf", "bad.pdf", "c.pdf"]);
    expect(r.uploaded).toHaveLength(2);
    expect(uploadSummary(r)).toEqual({ ok: false, message: "2 of 3 files attached. Not attached: bad.pdf (file exceeds 25 MB)." });
    expect(uploadSummary({ uploaded: [{ file: f("a"), attachment: null }], failed: [] }).message).toBe("1 file attached.");
  });
  it("says a size only when there is one", () => {
    expect(fileSize(null)).toBe("");
    expect(fileSize(2048)).toBe("2 KB");
    expect(fileSize(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});

describe("request table", () => {
  const client = { id: A, name: "Rajesh Patel" };
  const members: FamilyMember[] = [{ id: A, name: "Rajesh Patel", role: "Head", isSelf: true }, { id: B, name: "Sunita Patel", role: "Spouse", isSelf: false }];

  it("turns rows into the API's lines, named from the member list", () => {
    const sip = { ...changeLineRequest(emptyLine(A), "sip_registration"), schemeName: "HDFC Flexi Cap", schemeCode: "HDFC1", amount: "5,000", sipDay: "5" };
    const kyc = { ...changeLineRequest(emptyLine(B), "kyc_renewal"), mode: "physical" as const };
    const r = tableLines([sip, kyc, emptyLine(A)], client, members);
    expect("lines" in r).toBe(true);
    if (!("lines" in r)) return;
    expect(r.lines).toHaveLength(2);
    expect(r.lines[0]).toMatchObject({ investorId: A, investorName: "Rajesh Patel", requestKey: "sip_registration", schemeName: "HDFC Flexi Cap", amount: 5000, sipDay: "5" });
    expect(r.lines[1]).toMatchObject({ investorId: B, investorName: "Sunita Patel", requestKey: "kyc_renewal", mode: "physical" });
    expect(taskTypeForLines(r.lines)).toBe(MULTI_FINANCIAL);
    expect(totalOfLines(r.lines)).toBe(5000);
    expect(channelOfLines(r.lines)).toBeNull();
    expect(titleForLines(r.lines, client.name)).toMatch(/— Rajesh Patel & family$/);
    expect(checklistForLines(r.lines).at(-1)).toBe("RTA data check");
  });
  it("says what a row is missing", () => {
    expect(tableLines([emptyLine(A)], client, members)).toEqual({ error: "Add at least one request." });
    expect(tableLines([changeLineRequest(emptyLine(A), "sip_registration")], client, members)).toEqual({ error: "Row 1: pick the scheme." });
    expect(tableLines([changeLineRequest(emptyLine(A), "kyc_renewal")], client, members)).toEqual({ error: "Row 1: choose Online KYC or Physical KYC." });
    expect(tableLines([{ ...changeLineRequest(emptyLine(A), "sip_registration"), schemeName: "X", amount: "lots" }], client, members)).toEqual({ error: "Row 1: enter amounts and units as numbers." });
    expect(tableLines([changeLineRequest(emptyLine(A), "sip_registration")], null, members)).toEqual({ error: "Pick the client these requests are for." });
  });
  it("a new request drops what it does not use and keeps the member", () => {
    const l = { ...changeLineRequest(emptyLine(B), "sip_registration"), schemeName: "X", sipDay: "5", mode: "online" as const };
    const k = changeLineRequest(l, "kyc_renewal");
    expect(k).toMatchObject({ investorId: B, requestKey: "kyc_renewal", schemeName: "", sipDay: "", mode: "online" });
  });
  it("changing the type keeps only that type's rows; a removed member's rows go to the client", () => {
    const rows = [changeLineRequest(emptyLine(B), "sip_registration"), changeLineRequest(emptyLine(A), "kyc_renewal")];
    const nf = keepLinesForCategory(rows, "non_financial", A);
    expect(nf.map((l) => l.requestKey)).toEqual(["kyc_renewal"]);
    expect(keepLinesForCategory(rows, "insurance", A)).toHaveLength(1);
    expect(reassignToMembers(rows, [members[0]], A).map((l) => l.investorId)).toEqual([A, A]);
    expect(reassignToMembers(rows, members, A)).toBe(rows);
  });
  it("reads typed figures", () => {
    expect(lineNum("5,00,000")).toBe(500000);
    expect(lineNum("")).toBeNull();
    expect(lineNum("-3")).toBeNull();
  });
});
