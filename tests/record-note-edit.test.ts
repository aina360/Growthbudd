/**
 * Editing a client's or a lead's note (2026-12-04): who gets the pencil, the
 * "edited" mark, the old text kept, and a lead's two copies staying one note.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { PgDialect } from "drizzle-orm/pg-core";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), tenant: vi.fn(), execute: vi.fn(), audit: vi.fn(), update: vi.fn(), lead: vi.fn(), editable: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({ requireSession: mocks.session }));
vi.mock("@/lib/auth/license", () => ({ assertActiveLicense: vi.fn() }));
vi.mock("@/db/client", () => ({ withTenant: mocks.tenant }));
vi.mock("@/lib/activities/scope", () => ({ activityScopeSql: async () => (await import("drizzle-orm")).sql`TRUE` }));
vi.mock("@/lib/leads/access", () => ({ loadEditableLead: mocks.editable, loadViewableLead: vi.fn() }));
vi.mock("@/lib/blueprints/auto-advance", () => ({ autoAdvance: vi.fn() }));
vi.mock("@/lib/audit", () => ({ recordAudit: mocks.audit, clientMetaFromHeaders: () => ({}) }));
vi.mock("@/lib/api/idempotent-mutation", () => ({
  withIdempotentMutation: async (_s: unknown, _r: unknown, _b: unknown, fn: (tx: unknown) => unknown) => mocks.tenant("t", fn),
}));
vi.mock("@/lib/api/error-handler", () => ({
  handleApiError: (e: { status?: number; message: string }) => Response.json({ error: e.message }, { status: e.status || 500 }),
}));

import { PATCH as patchActivity } from "@/app/api/activities/[id]/route";
import { PATCH as patchLeadNote } from "@/app/api/leads/[id]/notes/route";
import { withEditState, type RecordNote } from "@/lib/notes/record-notes";
import { rewriteLeadNoteBlock, safeNoteText } from "@/lib/notes/lead-note-blocks";
import { fromActivities, fromLeadNotes, mergeTimeline } from "@/lib/timeline";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

const mine = "11111111-1111-4111-8111-111111111111";
const theirs = "22222222-2222-4222-8222-222222222222";
const me = "33333333-3333-4333-8333-333333333333";

const log = [
  "[2026-12-04 06:00 · note · Pooja Shah]\nWants a SIP",
  "[2026-12-01 09:30 · call · Aditya Panchal]\nOlder, only in the log",
].join("\n\n---\n\n");

describe("who may edit a note", () => {
  const notes: RecordNote[] = [
    { id: `act-${mine}`, kind: "note", at: "2026-12-04T06:00:00.000Z", title: "Note", body: "mine", meta: null },
    { id: `act-${theirs}`, kind: "call", at: "2026-12-03T06:00:00.000Z", title: "Call", body: "Subject\ntheirs", meta: null },
  ];
  const tx = {
    select: () => ({
      from: () => ({
        where: async () => [
          { id: mine, ownerUserId: me, notes: "mine" },
          { id: theirs, ownerUserId: "someone-else", notes: "theirs" },
        ],
      }),
    }),
    execute: async () => ({ rows: [{ id: theirs, at: "2026-12-04T07:00:00Z", by: "Aditya" }] }),
  } as any;

  it("is the person who wrote it", async () => {
    const [a, b] = await withEditState(tx, "t", notes, { userId: me, canEditAny: false });
    expect(a.edit).toEqual({ activityId: mine, text: "mine" });
    expect(b.edit).toBeUndefined();
  });

  it("or a firm-wide manager, editing the note's own text without the subject line", async () => {
    const [, b] = await withEditState(tx, "t", notes, { userId: me, canEditAny: true });
    expect(b.edit).toEqual({ activityId: theirs, text: "theirs" });
    expect(b.edited).toEqual({ at: "2026-12-04T07:00:00.000Z", by: "Aditya" });
  });

  it("covers a lead's text-log entries by the author's name, if they may edit the lead", async () => {
    const blocks = mergeTimeline(fromLeadNotes(log));
    const none = { execute: async () => ({ rows: [] }) } as any;
    const lead = { id: "l", userName: "Aditya Panchal", canEdit: true };
    const [first, second] = await withEditState(none, "t", blocks, { userId: me, canEditAny: false, lead });
    expect(first.edit).toBeUndefined();
    expect(second.edit).toEqual({ blockAt: "2026-12-01T09:30:00.000Z", text: "Older, only in the log" });
    const readOnly = await withEditState(none, "t", blocks, { userId: me, canEditAny: true, lead: { ...lead, canEdit: false } });
    expect(readOnly.every((n) => !n.edit)).toBe(true);
  });
});

describe("a lead's text log", () => {
  const at = Date.parse("2026-12-04T06:00:00Z");

  it("rewrites one entry and leaves the rest", () => {
    const out = rewriteLeadNoteBlock(log, (b) => b.at === at, "Wants two SIPs")!;
    expect(out.log).toBe(log.replace("Wants a SIP", "Wants two SIPs"));
    expect(out.block).toMatchObject({ author: "Pooja Shah", body: "Wants a SIP" });
    expect(rewriteLeadNoteBlock(log, () => false, "x")).toBeNull();
  });

  it("still shows an edited note once", () => {
    const next = "Wants two SIPs\n\n---\n\nand a policy";
    const copy = rewriteLeadNoteBlock(log, (b) => b.at === at, safeNoteText(next))!;
    const activity = { id: mine, kind: "note", notes: safeNoteText(next), occurredAt: new Date(at + 20_000) };
    const shown = mergeTimeline(fromActivities([activity]), fromLeadNotes(copy.log));
    expect(shown).toHaveLength(2); // the edited note, and the older one
    expect(fromLeadNotes(copy.log)).toHaveLength(2); // the typed separator did not split it
  });

  it("drops an emptied entry", () => {
    expect(fromLeadNotes(rewriteLeadNoteBlock(log, (b) => b.at === at, "")!.log)).toHaveLength(1);
  });
});

describe("saving", () => {
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  const req = (url: string, body: unknown) => new NextRequest(`https://crm.test${url}`, { method: "PATCH", body: JSON.stringify(body) });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue({ tenantId: "t", userId: me, name: "Aditya Panchal", roles: ["rm"] });
    const before = { id: mine, ownerUserId: me, notes: "Wants a SIP", subjectType: "lead", subjectId: theirs, occurredAt: new Date("2026-12-04T06:00:20Z") };
    const selection: any = { from: () => selection, where: () => selection, limit: () => selection, for: () => mocks.lead() };
    const mutation: any = { set: (v: unknown) => { mocks.update(v); return mutation; }, where: () => mutation, returning: async () => [{ id: mine }] };
    mocks.lead.mockResolvedValue([before]);
    mocks.execute.mockResolvedValue({ rows: [{ id: mine, follow_up_notes: log }] });
    mocks.tenant.mockImplementation(async (_t: unknown, fn: (tx: unknown) => unknown) =>
      fn({ execute: mocks.execute, select: () => selection, update: () => mutation }));
  });

  it("rewrites the lead's copy along with the activity", async () => {
    const res = await patchActivity(req(`/api/activities/${mine}`, { notes: "Wants two SIPs", expectedNotes: "Wants a SIP" }), ctx(mine));
    expect(res.status).toBe(200);
    const queries = mocks.execute.mock.calls.map((c) => new PgDialect().sqlToQuery(c[0]));
    const write = queries.find((q) => q.sql.includes("UPDATE leads"))!;
    expect(write.params[0]).toBe(log.replace("Wants a SIP", "Wants two SIPs"));
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ before: { notes: "Wants a SIP" }, meta: { notesRewritten: true } });
  });

  const entry = { at: "2026-12-01T09:30:00.000Z", notes: "Corrected", expectedNotes: "Older, only in the log" };
  const saveEntry = (body: unknown) => patchLeadNote(req(`/api/leads/${theirs}/notes`, body), ctx(theirs));

  it("saves a text-log entry for its author, keeping the old text", async () => {
    mocks.lead.mockResolvedValue([{ log }]);
    expect((await saveEntry(entry)).status).toBe(200);
    expect(mocks.editable).toHaveBeenCalled();
    expect(mocks.update.mock.calls[0][0].followUpNotes).toBe(log.replace("Older, only in the log", "Corrected"));
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ action: "lead.note_edit", before: { notes: "Older, only in the log" } });
  });

  it("refuses someone else's entry, and one that changed meanwhile", async () => {
    mocks.lead.mockResolvedValue([{ log }]);
    expect((await saveEntry({ at: "2026-12-04T06:00:00.000Z", notes: "x", expectedNotes: "Wants a SIP" })).status).toBe(403);
    expect((await saveEntry({ ...entry, expectedNotes: "Something else" })).status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

describe("wiring", () => {
  it("both cards carry the edit state", () => {
    expect(read("src/app/api/investors/[id]/notes/route.ts")).toContain("withEditState(");
    expect(read("src/app/api/leads/[id]/notes/route.ts")).toContain("withEditState(");
    expect(read("src/components/common/RecordNotes.tsx")).toContain("expectedNotes: editing.was");
    // "Edit lead" starts from the notes as they are now.
    expect(read("src/components/leads/LeadEditPanel.tsx")).toContain("onClick={startEditing}");
  });
});
