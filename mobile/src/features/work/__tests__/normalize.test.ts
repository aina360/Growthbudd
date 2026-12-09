// The api modules are imported for their pure helpers; the network client is not needed.
jest.mock("../../../api/client", () => ({ api: {}, ApiError: class extends Error {} }));
jest.mock("../../../lib/offlineQueue", () => ({ queuedPatch: jest.fn(), queuedPost: jest.fn() }));

import { arr, bool, num, str } from "../coerce";
import { normalizeChecklist, normalizeTask, normalizeTaskPage, normalizeRelated, normalizeAttachments, normalizeComments, normalizeKpis } from "../../tasks/normalize";
import { normalizeActionItems, normalizeAttendees, normalizeMeeting, normalizeMeetingList, normalizeMeetingTeam } from "../../meetings/normalize";
import { normalizeServiceRequest, normalizeServiceRequests } from "../../service-requests/normalize";
import { normalizeActivity, normalizeActivityList } from "../../activities/normalize";
import { normalizeCalendarFeed } from "../../calendar/api";
import { normalizeNotifications } from "../../notifications/api";
import { checklistProgress, slaInfo } from "../../tasks/api";
import { isSlaBreached, slaCountdown } from "../../service-requests/api";

describe("coerce", () => {
  it("reads production values without throwing", () => {
    expect(str("  ")).toBeNull();
    expect(str(12)).toBe("12");
    expect(str({ a: 1 })).toBeNull();
    expect(num("1,25,000.50")).toBe(125000.5);
    expect(num("abc")).toBeNull();
    expect(num(null)).toBeNull();
    expect(num("")).toBeNull();
    expect(bool("true")).toBe(true);
    expect(bool(null)).toBe(false);
    expect(arr({ 0: "x" })).toEqual([]);
  });
});

describe("tasks", () => {
  it("normalises a raw row with odd meta", () => {
    const t = normalizeTask({
      id: "t1", title: null, status: "waiting_on_rta", collaboratorIds: "u2", requiresApproval: "true", approvalStatus: "maybe",
      meta: {
        checklist: { not: "an array" },
        request: { lines: [null, { requestKey: "sip_registration", amount: "5000.00", investorName: null }], rows: "x" },
        infoRequest: { question: "" },
        boValue: "12000",
      },
      sops: [{ sopId: "s1", markdown: null }],
    });
    expect(t.title).toBeNull();
    expect(t.collaboratorIds).toEqual([]);
    expect(t.requiresApproval).toBe(true);
    expect(t.approvalStatus).toBeNull();
    expect(t.meta?.checklist).toEqual([]);
    expect(t.meta?.request?.lines).toHaveLength(1);
    expect(t.meta?.request?.lines?.[0].amount).toBe(5000);
    expect(t.meta?.request?.lines?.[0].investorName).toBe("");
    expect(t.meta?.request?.rows).toEqual([]);
    expect(t.meta?.infoRequest).toBeNull();
    expect(t.meta?.boValue).toBe(12000);
    expect(t.sops?.[0].markdown).toBe("");
    expect(t.sops?.[0].title).toBe("Procedure");
  });

  it("keeps a task with no meta as meta null and survives a non-object", () => {
    expect(normalizeTask({ id: "x", meta: "oops" }).meta).toBeNull();
    expect(normalizeTask(null).id).toBe("");
    expect(normalizeTask(normalizeTask({ id: "x", title: "A" }))).toEqual(normalizeTask({ id: "x", title: "A" }));
  });

  it("turns sub-tasks into items with unique ids and text", () => {
    const items = normalizeChecklist(["Call client", { id: 7, text: "Collect form", status: "done_ish", done: "true" }, { id: 7, text: "Dup id" }, { text: "  " }, null]);
    expect(items.map((i) => i.text)).toEqual(["Call client", "Collect form", "Dup id"]);
    expect(new Set(items.map((i) => i.id)).size).toBe(3);
    expect(items[1].status).toBeUndefined();
    expect(items[1].done).toBe(true);
    expect(checklistProgress({ meta: { checklist: "nope" } } as any)).toEqual({ done: 0, total: 0 });
  });

  it("drops list rows without an id and reads the total as a number", () => {
    const p = normalizeTaskPage({ tasks: [{ id: "a" }, { title: "no id" }], total: "41" });
    expect(p.tasks).toHaveLength(1);
    expect(p.total).toBe(41);
    expect(normalizeTaskPage(undefined)).toEqual({ tasks: [], total: 0 });
  });

  it("cleans related links, files, comments and KPIs", () => {
    const r = normalizeRelated({ links: [{ kind: "client", id: "c1", name: null, href: null }, { kind: "spaceship", id: "x" }], canEdit: 1 });
    expect(r.links).toEqual([{ kind: "client", id: "c1", name: "—", sub: null, href: "#", fixed: false }]);
    expect(r.canEdit).toBe(true);
    expect(normalizeAttachments([{ id: "f", fileName: null, sizeBytes: "2048" }, { fileName: "no id" }])).toEqual([
      expect.objectContaining({ id: "f", fileName: "File", sizeBytes: 2048 }),
    ]);
    expect(normalizeComments([{ id: "c", body: null, mentions: "x" }])[0]).toEqual(expect.objectContaining({ body: "", mentions: [] }));
    expect(normalizeKpis({ open: "4", today: null })).toEqual({ open: 4, today: null, overdue: null, slaRisk: null });
  });

  it("reads an SLA in Postgres text and ignores a bad one", () => {
    const soon = new Date(Date.now() + 2 * 3_600_000).toISOString().replace("T", " ").replace("Z", "+00");
    expect(slaInfo({ slaDueAt: soon, status: "open" } as any)?.tone).toBe("warning");
    expect(slaInfo({ slaDueAt: "garbage", status: "open" } as any)).toBeNull();
  });
});

describe("meetings", () => {
  it("normalises attendees, action items and attachments from imports", () => {
    const m = normalizeMeeting({
      id: "m1", subject: "", attendees: ["Mr Shah", { name: null }, { name: "Ravi", kind: "alien", role: "boss" }, { name: "Asha", kind: "user", refId: "u1" }],
      action_items: ["Send SOA", { text: "Old shape" }, { title: null, taskId: "t9" }, 3], attachments: null, reschedule_count: "2", prep: "x",
    });
    expect(m.subject).toBeNull();
    expect(m.attendees).toEqual([
      { name: "Mr Shah", role: "other", isExternal: true },
      { name: "Ravi", role: "other", isExternal: true },
      { name: "Asha", role: "rm", isExternal: false, kind: "user", refId: "u1" },
    ]);
    expect(m.action_items).toEqual([{ title: "Send SOA" }, { title: "Old shape" }, { title: "", taskId: "t9" }]);
    expect(m.attachments).toEqual([]);
    expect(m.reschedule_count).toBe(2);
    expect(m.prep).toBeNull();
  });

  it("keeps the list keyed and the team printable", () => {
    const l = normalizeMeetingList({ meetings: [{ id: "a", status: null }, { subject: "no id" }], stats: { upcoming: "3" } });
    expect(l.meetings).toHaveLength(1);
    expect(l.stats?.upcoming).toBe(3);
    expect(normalizeMeetingList(null)).toEqual({ meetings: [], stats: null });
    expect(normalizeMeetingTeam({ team: [{ id: "u", name: null }, { name: "x" }] })).toEqual({ team: [{ id: "u", name: "—" }], me: "" });
    expect(normalizeActionItems(undefined)).toEqual([]);
    expect(normalizeAttendees([{ name: "x".repeat(200) }])[0].name).toHaveLength(120);
  });
});

describe("service requests", () => {
  it("reads timeline, CSAT and dates safely", () => {
    const r = normalizeServiceRequest({ id: "s", timeline: [null, { event: null, at: null }], csatRating: "4", subject: 5, slaResolutionAt: "2020-01-01 10:00:00+00", status: "open" });
    expect(r.timeline).toEqual([{ at: "", by: "", event: "note" }]);
    expect(r.csatRating).toBe(4);
    expect(r.subject).toBe("5");
    expect(isSlaBreached(r)).toBe(true);
    expect(normalizeServiceRequest({ csatRating: "9" }).csatRating).toBeNull();
    expect(normalizeServiceRequests([{ id: "a" }, {}])).toHaveLength(1);
    expect(slaCountdown("resolution", "not a date")).toBeNull();
  });
});

describe("activities", () => {
  it("reads durations and counts that arrive as text", () => {
    expect(normalizeActivity({ id: "a", duration_sec: "125", subject_type: "client" })).toEqual(expect.objectContaining({ duration_sec: 125, subject_type: null }));
    const l = normalizeActivityList({ activities: [{ id: "a" }, null], stats: { total: "10", calls_today: null } });
    expect(l.activities).toHaveLength(1);
    expect(l.stats).toEqual({ total: 10, calls_today: null, visits_week: null, followups_due: null });
    expect(normalizeActivityList({}).stats).toBeNull();
  });
});

describe("calendar", () => {
  it("places items by day and drops the unplaceable", () => {
    const f = normalizeCalendarFeed({ items: [
      { id: "task-1", kind: "task", date: "2026-12-04T00:00:00.000Z", title: null, href: null },
      { id: "task-1", kind: "task", date: "2026-12-04" },
      { id: "x", kind: null, date: "2026-12-04" },
      { id: "y", kind: "sip", date: null },
    ] });
    expect(f.items).toEqual([expect.objectContaining({ id: "task-1", date: "2026-12-04", title: "—", href: "" })]);
    expect(normalizeCalendarFeed(undefined).items).toEqual([]);
  });
});

describe("notifications", () => {
  it("keeps rows renderable and never marks a made-up id", () => {
    const n = normalizeNotifications({ notifications: [{ title: 7, body: {}, createdAt: null }], unreadCount: "3" });
    expect(n.notifications[0]).toEqual(expect.objectContaining({ id: "n-0", title: "7", body: null }));
    expect(n.unreadCount).toBe(3);
    expect(normalizeNotifications({ notifications: null }).notifications).toEqual([]);
  });
});
