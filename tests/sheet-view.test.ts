/**
 * Sheet view (Leads, Clients): reading what people type and paste, what is
 * flagged, undo / paste / fill, keeping unsaved work while the page moves on,
 * and how a save reaches the records' own APIs.
 */
import { describe, expect, it, vi } from "vitest";
import { clientCells, clientRequests, leadCells, leadRequests, sheetStage } from "@/lib/sheet/cells";
import { clientSheetColumns, leadSheetColumns, personOptions } from "@/lib/sheet/columns";
import { checkCell, cleanValue, parseClipboard, sheetConflicts, showValue, toClipboard, type SheetColumn, type SheetRow } from "@/lib/sheet/core";
import { SheetModel } from "@/lib/sheet/model";
import { saveRow, saveRows } from "@/lib/sheet/save";
import { can } from "@/lib/auth/rbac";

const NEHA = "11111111-1111-4111-8111-111111111111";
const RAHUL = "22222222-2222-4222-8222-222222222222";
const GONE = "33333333-3333-4333-8333-333333333333";
const people = [{ id: NEHA, name: "Neha Shah", email: "n@x.in" }, { id: RAHUL, name: "Rahul Mehta", email: "r@x.in" }];

const lead = (id: string, over: Record<string, unknown> = {}): SheetRow => ({
  id, href: `/dashboard/leads/${id}`,
  cells: leadCells({ name: `Lead ${id}`, phone: "9000012345", email: "a@b.in", city: "Surat", stage: "new", ownerId: NEHA, source: "website", leadScore: 40, createdAt: "2026-12-01T05:00:00Z", ...over }),
});
const leadCols = (rows: SheetRow[] = [], canAssign = true) => leadSheetColumns({
  rows, people, canAssign, personName: () => "Someone who left", stageName: (s) => `Stage ${s}`, stageTone: () => "blue",
  stages: [["new", "New"], ["call_done", "Contacted"], ["meeting_scheduled", "Meeting Scheduled"], ["proposal_sent", "Proposal Sent"], ["won_lead", "Won"], ["not_qualified", "Lost"]].map(([key, label]) => ({ key, label, tone: "blue" as const })),
});
const clientCols = (over = {}) => clientSheetColumns({ rows: [], people, canAssign: true, personName: () => "x", categories: [{ value: "A", label: "Gold" }], categoryName: (c) => c, categoryAuto: false, occupations: ["Doctor"], allowed: () => true, ...over });
const col = (list: SheetColumn[], key: string) => list.find((c) => c.key === key)!;
const make = (rows: SheetRow[], canAssign = true) => new SheetModel(leadCols(rows, canAssign), rows, "p1");
const at = (m: SheetModel, r: number, key: string) => { m.a = { r, c: m.cols.findIndex((c) => c.key === key) }; m.b = { ...m.a }; };
const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

describe("reading what is typed or pasted", () => {
  const L = leadCols();
  const C = clientCols();
  it.each([
    [col(L, "phone"), "+91 90000-12345", "9000012345"],
    [col(L, "phone"), "09000012345", "9000012345"],
    [col(L, "phone"), "+971 50 123 4567", "+971501234567"],
    [col(L, "phone"), "call later", "call later"],
    [col(L, "email"), " A@B.IN ", "a@b.in"],
    [col(L, "nextFollowUpAt"), "25/12/2026", "2026-12-25"],
    [col(L, "nextFollowUpAt"), "5 jan 27", "2027-01-05"],
    [col(L, "nextFollowUpAt"), "2026-12-25 00:00:00", "2026-12-25"],
    [col(L, "nextFollowUpAt"), "31/02/2026", "31/02/2026"],
    [col(L, "intendedAmount"), "₹ 5,00,000", "500000"],
    [col(L, "intendedAmount"), "5 lakh", "500000"],
    [col(L, "intendedAmount"), "1.2 cr", "12000000"],
    [col(L, "stage"), "proposal sent", "proposal_sent"],
    [col(L, "ownerId"), "rahul mehta", RAHUL],
    [col(L, "lostReason"), "Moved abroad", "Moved abroad"],
    [col(L, "notes"), "one\r\ntwo", "one\ntwo"],
    [col(C, "pan"), "abcde 1234f", "ABCDE1234F"],
    [col(C, "clientCategory"), "gold", "A"],
    [col(C, "occupation"), "doctor", "Doctor"],
    [col(C, "occupation"), "Pilot", "Pilot"],
  ])("%#", (c, typed, stored) => expect(cleanValue(c, typed)).toBe(stored));

  it("shows dates, money and choices the way people read them", () => {
    expect(showValue(col(L, "nextFollowUpAt"), "2026-12-25")).toBe("25 Dec 2026");
    expect(showValue(col(L, "intendedAmount"), "1250000")).toBe("₹12,50,000");
    expect(showValue(col(L, "ownerId"), NEHA)).toBe("Neha Shah");
  });

  it("tells two people of one name apart", () => {
    expect(personOptions([...people, { id: GONE, name: "Neha Shah", email: "n2@x.in" }]).map((o) => o.label)).toEqual(["Neha Shah (n@x.in)", "Rahul Mehta", "Neha Shah (n2@x.in)"]);
  });

  it("reads Excel's clipboard, line breaks and quotes included, and writes it back", () => {
    const rows = [["Surat", "line 1\nline 2"], ['say "hi"', ""]];
    expect(parseClipboard(toClipboard(rows))).toEqual(rows);
    expect(parseClipboard("a\tb\r\nc\td\r\n")).toEqual([["a", "b"], ["c", "d"]]);
    expect(parseClipboard('"loose quote\tb')).toEqual([['"loose quote', "b"]]);
    expect(parseClipboard('"q"')).toEqual([["q"]]);
    expect(parseClipboard("")).toEqual([[""]]);
  });
});

describe("what is flagged", () => {
  const L = leadCols();
  const check = (key: string, value: string, was = "", row = {}, wasRow = {}, cols = L) => checkCell(col(cols, key), value, was, { [key]: value, ...row }, { [key]: was, ...wasRow });
  it("says what is wrong, only on a changed cell", () => {
    expect(check("phone", "98250")).toBe("Mobile needs 10 digits");
    expect(check("phone", "98250", "98250")).toBe("");
    expect(check("phone", "+971501234567")).toBe("");
    expect(check("phone", "", "9000012345")).toBe("");
    expect(check("email", "a@b")).toBe("This is not a full email address");
    expect(check("nextFollowUpAt", "tomorrow")).toBe("Not a date. Try 25 Dec 2026");
    expect(check("intendedAmount", "lots")).toBe("Numbers only");
    expect(check("name", "", "Kiran")).toBe("Name is needed");
    expect(check("ownerId", "", NEHA)).toBe("Choose a person");
    expect(check("ownerId", "Suresh", NEHA)).toMatch(/not in the/);
    expect(check("pan", "", "ABC••••4F", {}, {}, clientCols())).toBe("PAN cannot be cleared");
    expect(check("pan", "ABC••••4F", "XYZ••••1A", {}, {}, clientCols())).toBe("PAN looks like ABCDE1234F");
  });
  it("sends Won and Meeting Scheduled to the lead, and needs a reason for Lost", () => {
    expect(check("stage", "won_lead", "new")).toMatch(/client record/);
    expect(check("stage", "meeting_scheduled", "new")).toMatch(/date and time/);
    expect(check("stage", "meeting_scheduled", "meeting_scheduled")).toBe("");
    expect(check("lostReason", "", "", { stage: "not_qualified" }, { stage: "new" })).toBe("Give a reason for Lost");
    expect(check("lostReason", "", "", { stage: "not_qualified" }, { stage: "not_qualified" })).toBe("");
  });
});

describe("the sheet", () => {
  it("counts changes, undoes them and leaves locked cells alone", () => {
    const m = make([lead("1"), lead("2")], false);
    at(m, 0, "city");
    m.b = { r: 1, c: m.a.c };
    m.paste("Mumbai\nPune");
    expect(m.tally().cells).toBe(2);
    m.undo();
    expect(m.tally().cells).toBe(0);
    m.redo();
    expect(m.rows.map((r) => r.cells.city)).toEqual(["Mumbai", "Pune"]);
    at(m, 0, "ownerId");
    expect(m.paste("Rahul Mehta").skipped).toBe(1);
    expect(m.rows[0].cells.ownerId).toBe(NEHA);
  });

  it("puts one copied cell in every selected cell, and says when rows do not fit", () => {
    const m = make([lead("1"), lead("2"), lead("3")]);
    at(m, 0, "city");
    m.b = { r: 2, c: m.a.c };
    m.paste("Rajkot");
    expect(m.rows.map((r) => r.cells.city)).toEqual(["Rajkot", "Rajkot", "Rajkot"]);
    at(m, 2, "city");
    expect(m.paste("a1\nb1\nc1").dropped).toBe(2);
  });

  it("fills down by repeating what is selected", () => {
    const m = make([lead("1", { city: "Pune" }), lead("2"), lead("3"), lead("4")]);
    at(m, 0, "city");
    m.fill(3);
    expect(m.rows.map((r) => r.cells.city)).toEqual(["Pune", "Pune", "Pune", "Pune"]);
  });

  it("asks a Lost lead for its reason, and drops the reason if the stage goes back", () => {
    const m = make([lead("1")]);
    const [stage, reason] = [col(m.columns, "stage"), col(m.columns, "lostReason")];
    expect(m.lockOf(m.rows[0], reason)).not.toBe("");
    m.set([{ row: m.rows[0], col: stage, text: "Lost" }]);
    expect(m.canSave(m.rows[0])).toBe(false);
    m.set([{ row: m.rows[0], col: reason, text: "Moved abroad" }]);
    expect(m.canSave(m.rows[0])).toBe(true);
    m.set([{ row: m.rows[0], col: stage, text: "New" }]);
    expect(m.tally().cells).toBe(0);
  });

  it("keeps unsaved work on another page, and still notices a colleague's change to it", () => {
    const m = make([lead("1"), lead("2")]);
    m.set([{ row: m.rows[0], col: col(m.columns, "city"), text: "Pune" }]);
    m.load(m.columns, [lead("9")], "p2");
    expect(m.rows.map((r) => r.id)).toEqual(["9"]);
    expect(m.tally().changed.map((r) => r.id)).toEqual(["1"]);
    m.showOnlyChanged(true);
    expect(m.rows.map((r) => r.id)).toEqual(["1"]);
    m.showOnlyChanged(false);
    m.load(m.columns, [lead("1", { city: "Rajkot", phone: "9111111111" })], "p1");
    expect(m.rows[0].cells).toMatchObject({ city: "Pune", phone: "9111111111" });
    expect(m.changesOf(m.rows[0])).toEqual({ to: { city: "Pune" }, was: { city: "Surat" } });
  });

  it("does not reshuffle rows after a save, and forgets everything on discard", () => {
    const m = make([lead("1"), lead("2")]);
    m.load(m.columns, [lead("2"), lead("1")], "p1");
    expect(m.rows.map((r) => r.id)).toEqual(["1", "2"]);
    m.set([{ row: m.rows[0], col: col(m.columns, "city"), text: "Pune" }]);
    m.discard();
    expect(m.tally().cells).toBe(0);
    expect(m.canUndo).toBe(false);
  });

  it("sorts blanks last, both ways", () => {
    const m = make([lead("1", { city: "" }), lead("2", { city: "Bhuj" }), lead("3", { city: "Anand" })]);
    m.sort = { key: "city", dir: 1 };
    m.arrange();
    expect(m.rows.map((r) => r.id)).toEqual(["3", "2", "1"]);
    m.sort = { key: "city", dir: -1 };
    m.arrange();
    expect(m.rows.map((r) => r.id)).toEqual(["2", "3", "1"]);
  });

  it("shows a value no longer offered on the record that holds it, but will not give it to another", () => {
    const m = make([lead("1", { ownerId: GONE, stage: "first_call_pending" }), lead("2")]);
    const rm = col(m.columns, "ownerId");
    expect(showValue(rm, GONE)).toBe("Someone who left");
    m.set([{ row: m.rows[1], col: rm, text: GONE }]);
    expect(m.errorOf(m.rows[1], rm)).toMatch(/no longer/);
    expect(m.canSave(m.rows[0])).toBe(true);
  });
});

describe("saving", () => {
  it("sends fields to the lead and the stage through the board's own step", () => {
    const [patch, move] = leadRequests("L", { city: "Pune", stage: "not_qualified", lostReason: "Fees" }, { city: "Surat", stage: "new", lostReason: "" });
    expect(patch).toMatchObject({ url: "/api/leads/L", method: "PATCH", body: { city: "Pune", expected: { city: "Surat" } } });
    expect(move).toMatchObject({ url: "/api/leads/L/blueprint/advance", method: "POST", keys: ["stage", "lostReason"], body: { toStageKey: "not_qualified", force: true, expectedStage: "new", fields: { lostReason: "Fees" } } });
    expect(leadRequests("L", { lostReason: "Fees" }, { lostReason: "x" })).toHaveLength(1);
  });

  it("changes only the city of a client's address, and clears with null", () => {
    const [q] = clientRequests("C", { city: "Pune", reviewFrequency: "monthly", phone: "", email: "" }, { city: "Surat", reviewFrequency: "days:45", phone: "9000012345", email: "a@b.in" });
    expect(q.body).toMatchObject({ address: { city: "Pune" }, addressAsOpened: { city: "Surat" }, reviewFrequency: "monthly", reviewFrequencyDays: null, phone: null, email: "" });
  });

  it("marks a saved row clean, a refused one with the reason, and keeps both kinds of work", async () => {
    const m = make([lead("1"), lead("2")]);
    const city = col(m.columns, "city");
    m.set(m.rows.map((row) => ({ row, col: city, text: "Pune" })));
    const send = vi.fn(async (url: unknown) => (String(url).endsWith("/1") ? reply(200) : reply(400, { error: "City is wrong", field: "city" })));
    expect(await saveRows(m, "leads", [...m.rows], () => {}, send as typeof fetch)).toMatchObject({ saved: 1, refused: 1 });
    expect(m.isChanged(m.rows[0])).toBe(false);
    expect(m.errorOf(m.rows[1], city)).toBe("City is wrong");
    expect(m.canSave(m.rows[1])).toBe(true);
  });

  it("asks when someone else changed the cell; keeping mine sends it from their value", async () => {
    const m = make([lead("1")]);
    const city = col(m.columns, "city");
    m.set([{ row: m.rows[0], col: city, text: "Pune" }]);
    const clash = async () => reply(409, { code: "conflict", conflicts: { city: "Rajkot" }, by: "Rahul Mehta" });
    expect(await saveRow(m, "leads", m.rows[0], clash as typeof fetch)).toBe("clash");
    expect(m.rows[0].clash.city).toEqual({ value: "Rajkot", by: "Rahul Mehta" });
    expect(m.canSave(m.rows[0])).toBe(false);
    m.resolve(m.rows[0], "city", "mine");
    expect(m.changesOf(m.rows[0])).toEqual({ to: { city: "Pune" }, was: { city: "Rajkot" } });
    m.resolve(m.rows[0], "city", "theirs");
  });

  it("does not ask when it already says the same (a family's new RM reached this member first)", async () => {
    const rows: SheetRow[] = [{ id: "c", href: "/", cells: clientCells({ name: "Kiran", rmId: NEHA, status: "active", address: { city: "Surat" } }) }];
    const m = new SheetModel(clientCols(), rows, "p");
    m.set([{ row: m.rows[0], col: col(m.columns, "rmId"), text: RAHUL }, { row: m.rows[0], col: col(m.columns, "city"), text: "Pune" }]);
    const send = vi.fn()
      .mockResolvedValueOnce(reply(409, { code: "conflict", conflicts: { rmId: RAHUL }, by: null }))
      .mockResolvedValueOnce(reply(200));
    expect(await saveRow(m, "clients", m.rows[0], send as unknown as typeof fetch)).toBe("saved");
    expect(JSON.parse(send.mock.calls[1][1].body).expected).toEqual({ rmId: RAHUL, city: "Surat" });
  });

  it("keeps the changes when the server or the sign-in fails", async () => {
    const m = make([lead("1")]);
    m.set([{ row: m.rows[0], col: col(m.columns, "city"), text: "Pune" }]);
    expect(await saveRow(m, "leads", m.rows[0], (async () => reply(500)) as typeof fetch)).toBe("failed");
    expect(await saveRow(m, "leads", m.rows[0], (async () => { throw new Error("offline"); }) as typeof fetch)).toBe("failed");
    expect(await saveRow(m, "leads", m.rows[0], (async () => reply(401)) as typeof fetch)).toBe("signed_out");
    expect(m.isChanged(m.rows[0])).toBe(true);
  });

  it("never holds a typed PAN once it is saved", async () => {
    const m = new SheetModel(clientCols(), [{ id: "c", href: "/", cells: clientCells({ name: "Kiran", pan: "ABCDE1234F" }) }], "p");
    expect(m.rows[0].cells.pan).toBe("ABC••••4F");
    m.set([{ row: m.rows[0], col: col(m.columns, "pan"), text: "pqrst9876z" }]);
    await saveRow(m, "clients", m.rows[0], (async () => reply(200)) as typeof fetch);
    expect(m.rows[0].cells.pan).toBe("PQR••••6Z");
  });
});

describe("cells and permission", () => {
  it("compares only what the sheet sent", () => {
    expect(sheetConflicts({ city: "Pune", name: "A" }, { city: "Surat" })).toEqual({ city: "Pune" });
    expect(sheetConflicts({ city: "Pune" }, { city: "Pune", unknown: "x" })).toBeNull();
    expect(sheetConflicts({ city: "Pune" }, undefined)).toBeNull();
  });
  it("reads follow-up dates in India and older names for Lost as Lost", () => {
    expect(leadCells({ nextFollowUpAt: "2026-12-24T19:00:00Z" }).nextFollowUpAt).toBe("2026-12-25");
    expect([sheetStage("Lost"), sheetStage(""), sheetStage("call_done")]).toEqual(["not_qualified", "new", "call_done"]);
  });
  it("is for the owner and branch heads until someone is given it", () => {
    expect(can(["owner"], "data.sheet")).toBe(true);
    expect(can(["branch_head"], "data.sheet")).toBe(true);
    expect(can(["rm"], "data.sheet")).toBe(false);
    expect(can(["rm"], "data.sheet", ["lead.view.assigned", "data.sheet"])).toBe(true);
  });
});
