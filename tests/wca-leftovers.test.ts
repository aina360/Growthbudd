/** What was left from the WCA insurance CRM (0487): a client's GSTIN, a meeting's reminders, where someone clocked in, a policy's Zoho files, and the policy export. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { mapLink } from "@/lib/attendance/place";
import { insurancePoliciesExport } from "@/lib/export/modules/insurance-marketing";
import { clientReminderDue } from "@/lib/insurance/issuance/core";
import { filedUnder, policyNoKey } from "@/lib/insurance/policy-care/zoho-files";
import { registerExtraConds } from "@/lib/insurance/register-filter";
import { cleanTypeDetails, overStoredDetails, TypeDetailsSchema } from "@/lib/investors/client-types";
import { meetingClone } from "@/lib/review-meetings/clone";
import { ReminderMinutes, remindersOf, reminderText } from "@/lib/review-meetings/reminders";

const GSTIN = "24AAAAA0000A1Z5", render = (q: SQL) => new PgDialect().sqlToQuery(q);

describe("a client's GSTIN", () => {
  it("is checked as typed, and may be empty", async () => {
    const { checkGstin } = await import("@/lib/legal/gst");
    const good = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((c) => `24AAACB1234C1Z${c}`).find((g) => checkGstin(g).ok)!;
    expect(TypeDetailsSchema.parse({ gstin: ` ${good.toLowerCase()} ` }).gstin).toBe(good);
    expect(TypeDetailsSchema.parse({ gstin: "" }).gstin).toBe("");
    expect(TypeDetailsSchema.safeParse({ gstin: "24ABC" }).error?.issues[0]?.message).toMatch(/GSTIN/i);
  });
  it("stays whatever the client type, and goes when emptied", () => {
    for (const t of ["individual", "huf", "company", "minor", "trust"]) expect(cleanTypeDetails(t, { gstin: GSTIN })?.gstin).toBe(GSTIN);
    expect(cleanTypeDetails("individual", { gstin: "" })?.gstin).toBeUndefined();
  });
  it("is never lost to a sender that does not know it", () => {
    const stored = { gstin: GSTIN, businessName: "A" };
    expect(overStoredDetails({ businessName: "B" }, stored)).toEqual({ businessName: "B", gstin: GSTIN });
    expect(overStoredDetails({ gstin: "" }, stored)).toEqual({ gstin: "" });
    expect(overStoredDetails(undefined, stored)).toBe(stored);
    expect(overStoredDetails({ businessName: "B" }, null)).toEqual({ businessName: "B" });
  });
});

describe("a meeting's reminders", () => {
  it("are the listed times, each once", () => {
    expect(ReminderMinutes.parse([1440, 0, 15, 15])).toEqual([0, 15, 1440]);
    expect([ReminderMinutes.parse([]), ReminderMinutes.parse(null)]).toEqual([[], null]);
    expect(ReminderMinutes.safeParse([7]).success).toBe(false);
    expect([remindersOf(null), remindersOf([])]).toEqual([[15], []]);
  });
  it("say how far off the meeting is", () => {
    expect([0, 60, 1440].map((m) => reminderText(m, "Mon, 4 Jan").title)).toEqual(["Your meeting starts now", "Meeting in 1 hour", "Meeting in 1 day"]);
    expect(reminderText(15, "x").title).toBe("Your meeting starts soon");
  });
  it("come along when a meeting is cloned", () => {
    const m = { meetingDate: "2027-01-05T05:40:00Z", investorId: randomUUID() };
    expect(meetingClone({ ...m, reminderMinutes: [60], remindAttendees: true }, { active: new Set() })).toMatchObject({ reminderMinutes: [60], remindAttendees: true });
    expect(meetingClone(m, { active: new Set() })).toMatchObject({ reminderMinutes: null, remindAttendees: false });
  });
});

describe("where someone clocked in", () => {
  it("is a map link only for a real place", () => {
    expect(mapLink("22.3072", "73.1812")).toBe("https://www.google.com/maps/search/?api=1&query=22.3072,73.1812");
    expect([mapLink(null, "73"), mapLink("", ""), mapLink(0, 0), mapLink(200, 10), mapLink("x", 1)]).toEqual([null, null, null, null, null]);
  });
});

describe("a policy's files from Zoho", () => {
  it("are the ones filed under its number, a date after it or not", () => {
    const key = policyNoKey("P/12-34 567")!, d = "From Zoho · Insurance · Health · ";
    expect([filedUnder(`${d}p1234567`, key), filedUnder(`${d}P/1234/567 · 2025-04-01`, key)]).toEqual([true, true]);
    expect([filedUnder(`${d}P12345678`, key), filedUnder("From Zoho · Client · P1234567", key), filedUnder(null, key)]).toEqual([false, false, false]);
    expect([policyNoKey("NA"), policyNoKey("PENDING"), policyNoKey("12")]).toEqual([null, null, null]);
  });
});

describe("the one reminder to the client", () => {
  const form = { status: "sent", sentAt: "2027-01-01T05:00:00.000Z", remindedAt: null as string | null, expiresAt: "2027-01-20T00:00:00.000Z" };
  const due = (o: Partial<typeof form>, since: string | null, day: string) => clientReminderDue({ ...form, ...o }, since, new Date(`${day}T06:00:00Z`), day);
  const SINCE = "2026-12-31T00:00:00.000Z";
  it("goes out after three days, once, and only when the owner switched it on first", () => {
    expect([due({}, SINCE, "2027-01-03"), due({}, SINCE, "2027-01-04"), due({ status: "opened" }, SINCE, "2027-01-05")]).toEqual([false, true, true]);
    expect([due({}, null, "2027-01-05"), due({}, "2027-01-02T00:00:00.000Z", "2027-01-05"), due({ remindedAt: "2027-01-04T05:00:00.000Z" }, SINCE, "2027-01-05")]).toEqual([false, false, false]);
    expect([due({ status: "submitted" }, SINCE, "2027-01-05"), due({}, SINCE, "2027-01-21")]).toEqual([false, false]);
  });
});

describe("the policy export", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const session = { tenantId: randomUUID(), userId: randomUUID(), roles: ["owner"], permissions: null, branchId: null } as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where = async (p: Record<string, string>) => render(sql.join(await insurancePoliciesExport.where!({ execute: async () => ({ rows: [] }) } as any, session, new URLSearchParams(p)), sql` AND `));
  it("narrows by the page's client, type, source, industry and loss filters", async () => {
    const plain = (await where({})).sql, client = randomUUID();
    for (const p of [{ investor: client }, { ctype: "head" }, { lsrc: "Referral" }, { ind: "none" }, { loss: "Price" }] as Array<Record<string, string>>) {
      const extra = render(sql.join(registerExtraConds(p, session.tenantId, false), sql` AND `));
      expect(plain).not.toContain(extra.sql.slice(0, 30));
      expect((await where(p)).sql.replace(/\$\d+/g, "?")).toContain(extra.sql.replace(/\$\d+/g, "?"));
    }
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("on a database", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let db: any, remind: (t: string) => Promise<number>, zoho: typeof import("@/lib/insurance/policy-care/zoho-files");
  const T = randomUUID(), RM = randomUUID(), MATE = randomUUID(), LEFT = randomUUID(), CLIENT = randomUUID(), HEAD = randomUUID(), OTHER = randomUUID(), FAMILY = randomUUID();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q = async (s: SQL) => (await db.withTenant(T, (tx: any) => tx.execute(s))).rows as any[];
  const meeting = async (inMinutes: number, o: { minutes?: string | null; attendees?: boolean } = {}) => {
    const id = randomUUID(), people = JSON.stringify([{ name: "M", role: "rm", isExternal: false, kind: "user", refId: MATE }, { name: "L", role: "rm", isExternal: false, kind: "user", refId: LEFT }, { name: "G", role: "other", isExternal: true, kind: "guest" }]);
    await q(sql`INSERT INTO review_meetings (id, tenant_id, investor_id, rm_id, meeting_type, meeting_date, meeting_mode, status, attendees, reminder_minutes, remind_attendees)
      VALUES (${id}::uuid, ${T}::uuid, ${CLIENT}::uuid, ${RM}::uuid, 'other', now() + ${inMinutes}::int * interval '1 minute', 'office', 'scheduled', ${people}::jsonb, ${o.minutes ?? null}::integer[], ${o.attendees ?? false})`);
    return id;
  };
  const told = async (id: string) => (await q(sql`SELECT user_id, title, meta->>'minutes' AS minutes FROM notifications WHERE tenant_id = ${T}::uuid AND meta->>'meetingId' = ${id} ORDER BY created_at, user_id`));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    db = await import("@/db/client");
    remind = (await import("@/lib/notifications/mobile")).createMeetingReminders;
    zoho = await import("@/lib/insurance/policy-care/zoho-files");
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${T}::uuid, 'Left test', 'Left test', ${`ARN-${T.slice(0, 8)}`})`);
    for (const [id, status] of [[RM, "active"], [MATE, "active"], [LEFT, "offboarded"]]) await q(sql`INSERT INTO users (id, tenant_id, name, email, roles, status) VALUES (${id}::uuid, ${T}::uuid, 'U', ${`${id}@example.test`}, '{rm}', ${status})`);
    for (const id of [CLIENT, HEAD, OTHER]) await q(sql`INSERT INTO investors (id, tenant_id, name, rm_id, status, family_id) VALUES (${id}::uuid, ${T}::uuid, 'Asha', ${RM}::uuid, 'active', NULL)`);
  }, 60_000);
  afterAll(async () => {
    for (const t of ["zoho_attachments", "insurance_claims", "attendance", "events_outbox", "notifications", "compliance_documents", "review_meetings", "investors", "families", "users"]) await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${T}::uuid`);
    await q(sql`DELETE FROM tenants WHERE id = ${T}::uuid`).catch(() => {});
  });

  it("reminds once 15 minutes before when nobody chose, and not for an empty list", async () => {
    const plain = await meeting(12), none = await meeting(12, { minutes: "{}" }), far = await meeting(40);
    expect([await remind(T), await remind(T)]).toEqual([1, 0]);
    expect(await told(plain)).toMatchObject([{ user_id: RM, title: "Your meeting starts soon", minutes: "15" }]);
    expect([await told(none), await told(far)]).toEqual([[], []]);
    // A reminder from before the choice existed still counts as sent.
    await q(sql`UPDATE notifications SET meta = meta - 'minutes' WHERE meta->>'meetingId' = ${plain} AND tenant_id = ${T}::uuid`);
    expect(await remind(T)).toBe(0);
  });

  it("sends each chosen time once, to the colleagues too, and never a pile of late ones", async () => {
    const id = await meeting(55, { minutes: "{0,15,60,1440}", attendees: true });
    await remind(T);
    // The day-before moment passed long ago: only "1 hour", to the RM and the active colleague.
    expect((await told(id)).map((n) => [n.user_id, n.minutes]).sort()).toEqual([[RM, "60"], [MATE, "60"]].sort());
    expect(await remind(T)).toBe(0);
    await q(sql`UPDATE review_meetings SET meeting_date = now() - interval '2 minutes' WHERE id = ${id}::uuid`);
    expect(await remind(T)).toBe(2);
    expect((await told(id)).filter((n) => n.title === "Your meeting starts now")).toHaveLength(2);
    // Booked long after its only reminder's moment: nothing late.
    const late = await meeting(180, { minutes: "{1440}" }), over = await meeting(-3, { minutes: "{15}" });
    expect([await remind(T), await told(late), await told(over)]).toEqual([0, [], []]);
  });

  it("books and edits a meeting with its reminders", async () => {
    const { createMeeting, MeetingCreateBody } = await import("@/lib/review-meetings/create");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const session = { tenantId: T, userId: RM, roles: ["owner"], permissions: null, branchId: null, email: "x", name: "U" } as any;
    const book = async (o: object) => {
      const body = MeetingCreateBody.parse({ investorId: CLIENT, meetingType: "other", meetingMode: "office", meetingDate: "2030-01-05T05:40:00Z", force: true, ...o });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const made = (await db.withTenant(T, (tx: any) => createMeeting(tx, session, body, { clientMeta: {} as any }))) as { id: string };
      return (await q(sql`SELECT reminder_minutes AS m, remind_attendees AS a FROM review_meetings WHERE id = ${made.id}::uuid`))[0];
    };
    expect(await book({ reminderMinutes: [60, 15], remindAttendees: true })).toEqual({ m: [15, 60], a: true });
    expect([await book({}), await book({ reminderMinutes: [] })]).toEqual([{ m: null, a: false }, { m: [], a: false }]);
  });

  it("exports where each person clocked in", async () => {
    const { attendanceExport } = await import("@/lib/export/modules/team-admin");
    await q(sql`INSERT INTO attendance (tenant_id, employee_user_id, attendance_date, status, clock_in_lat, clock_in_lng) VALUES (${T}::uuid, ${RM}::uuid, current_date, 'present', 22.3, 73.1)`);
    const col = (k: string) => attendanceExport.columns.find((c) => c.key === k)!;
    const [r] = await q(sql`SELECT ${col("clock_in_place").sql as SQL} AS i, ${col("clock_out_place").sql as SQL} AS o FROM ${attendanceExport.from as SQL} WHERE a.tenant_id = ${T}::uuid`);
    expect(r).toEqual({ i: "22.3, 73.1", o: null });
    expect([col("clock_in_place").flag, col("clock_out_place").flag]).toEqual(["attendanceLocation", "attendanceLocation"]);
  });

  it("finds a policy's Zoho files on the client and the family, never on anyone else", async () => {
    await q(sql`INSERT INTO families (id, tenant_id, head_name, primary_investor_id) VALUES (${FAMILY}::uuid, ${T}::uuid, 'F', ${HEAD}::uuid)`);
    await q(sql`UPDATE investors SET family_id = ${FAMILY}::uuid WHERE id IN (${CLIENT}::uuid, ${HEAD}::uuid)`);
    const put = async (owner: string, desc: string) => {
      const id = randomUUID();
      await q(sql`INSERT INTO compliance_documents (id, tenant_id, name, description, category, related_entity_type, related_entity_id, storage_key)
        VALUES (${id}::uuid, ${T}::uuid, 'a.pdf', ${desc}, 'other', 'investor', ${owner}::uuid, 'k')`);
      return id;
    };
    const d = "From Zoho · Insurance · Health · ";
    const own = await put(CLIENT, `${d}AB/1234-5`), head = await put(HEAD, `${d}AB12345 · 2025-01-01`), strange = await put(OTHER, `${d}AB12345`);
    await put(CLIENT, `${d}AB99999`);
    const p = { tenantId: T, investorId: CLIENT, policyNumber: "ab 12345" };
    await db.withTenant(T, async (tx: never) => {
      expect((await zoho.zohoFilesOf(tx, p)).map((f) => f.id).sort()).toEqual([own, head].sort());
      expect((await zoho.zohoFileOf(tx, p, head))?.id).toBe(head);
      expect([await zoho.zohoFileOf(tx, p, strange), await zoho.zohoFileOf(tx, p, "x"), await zoho.zohoFilesOf(tx, { ...p, policyNumber: null })]).toEqual([null, null, []]);
    });
  });

  it("finds a claim's Zoho files by the record it came from, and a policy's whatever its number", async () => {
    const engine = await import("@/lib/imports/zoho/attachments/engine");
    const copy = async (parent: string, owner: string, name: string, doc: boolean) => {
      const id = randomUUID(), key = doc ? `k-${id}` : null;
      await q(sql`INSERT INTO zoho_attachments (tenant_id, zoho_id, parent_zoho_id, parent_module, file_name, size_bytes, status, target_type, target_id, storage_key)
        VALUES (${T}::uuid, ${id}, ${parent}, 'WCFW_Claim', ${name}, 10, ${doc ? "done" : "skipped"}, 'investor', ${owner}::uuid, ${key})`);
      if (doc) await q(sql`INSERT INTO compliance_documents (id, tenant_id, name, description, category, related_entity_type, related_entity_id, storage_key)
        VALUES (${id}::uuid, ${T}::uuid, ${name}, 'From Zoho · Claim · Health', 'other', 'investor', ${owner}::uuid, ${key})`);
      return id;
    };
    const A = "900000000000000001", B = "900000000000000002", C = "900000000000000003";
    const bill = await copy(A, CLIENT, "bill.pdf", true), strange = await copy(A, OTHER, "other.pdf", true);
    await copy(B, CLIENT, "BILL.pdf", false); // the same paper on another record: kept once
    await copy(C, CLIENT, "elsewhere.pdf", true);
    const claim = { tenantId: T, investorId: CLIENT, comments: `From Zoho WCFW Claim #${A}` };
    expect(zoho.zohoRecordsIn(`a #${A}\nb #${B}, #12`)).toEqual([A, B]);
    await db.withTenant(T, async (tx: never) => {
      const names = async (c: object) => (await zoho.zohoFilesOfClaim(tx, { ...claim, ...c })).map((f) => f.id);
      expect([await names({}), await names({ comments: `#${B}` }), await names({ comments: null }), await names({ investorId: null })]).toEqual([[bill], [bill], [], []]);
      expect([(await zoho.zohoFileOfClaim(tx, claim, bill))?.storageKey, await zoho.zohoFileOfClaim(tx, claim, strange)]).toEqual([`k-${bill}`, null]);
      expect((await zoho.zohoFilesOf(tx, { tenantId: T, investorId: CLIENT, policyNumber: null, remarks: `#${A}` })).map((f) => f.id)).toEqual([bill]);
    });
    // Zoho names no client: the claim here says whose the file is, and a new look picks it up.
    await q(sql`INSERT INTO insurance_claims (tenant_id, investor_id, proposer_name, comments) VALUES (${T}::uuid, ${CLIENT}::uuid, 'Asha', ${`From Zoho #${B}`})`);
    await q(sql`INSERT INTO zoho_attachments (tenant_id, zoho_id, parent_zoho_id, parent_module, file_name, status, reason) VALUES
      (${T}::uuid, '1', ${B}, 'Personal_Claim', 'x', 'skipped', 'Claim with no client in Aina'), (${T}::uuid, '2', ${B}, 'Calls', 'x', 'skipped', 'Call with no client in Aina')`);
    await db.withTenant(T, async (tx: never) => {
      expect([await engine.clientOfImported(tx, T, B), await engine.clientOfImported(tx, T, C)]).toEqual([CLIENT, null]);
      await engine.reopenInsurance(tx, T);
    });
    expect((await q(sql`SELECT zoho_id, status FROM zoho_attachments WHERE tenant_id = ${T}::uuid AND zoho_id IN ('1', '2') ORDER BY 1`)).map((r) => r.status)).toEqual(["pending", "skipped"]);
  });
});
