/**
 * Team Trainings against the database: planning, marking, repeating, who sees
 * whom, that a tile's number is its list, and that one firm never sees another's.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureStarterPackage } from "./helpers/starter-package";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("team trainings against the database", () => {
  const tenant = crypto.randomUUID();
  const other = crypto.randomUUID();
  const north = crypto.randomUUID();
  const south = crypto.randomUUID();
  const [owner, head, asha, bimal, chetan, left, outsider] = Array.from({ length: 7 }, () => crypto.randomUUID());
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let svc: typeof import("@/lib/trainings/service");
  let entry: typeof import("@/lib/trainings/entry");
  let list: typeof import("@/lib/trainings/list-filter");
  let ist: typeof import("@/lib/dates/ist-input");

  type Scope = import("@/lib/trainings/access").TrainingScope;
  const firm: Scope = { kind: "firm", userId: owner };
  const branch: Scope = { kind: "branch", userId: head, branchId: north };
  const self = (userId: string): Scope => ({ kind: "self", userId });
  const as = (userId: string) => ({ tenantId: tenant, userId });

  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));
  type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];
  const run = <T>(fn: (tx: Tx) => Promise<T>, t = tenant) => withTenant(t, fn, { userId: owner });

  const body = (o: Record<string, unknown> = {}) => ({ title: "AML refresher", category: "regulatory", mode: "online", startsAt: ist.istDayInput(-3), durationHours: 2, attendeeIds: [asha, bimal], ...o });
  const add = (o: Record<string, unknown> = {}, scope: Scope = firm) =>
    run((tx) => svc.createTraining(tx, as(scope.userId), scope, entry.NewTrainingBody.parse(body(o))));
  const edit = (id: string, o: Record<string, unknown>, scope: Scope = firm) =>
    run((tx) => svc.updateTraining(tx, as(scope.userId), scope, id, entry.TrainingBody.parse(body(o))));
  const mark = (id: string, rows: Array<Record<string, unknown>>, scope: Scope = firm) =>
    run((tx) => svc.saveAttendance(tx, as(scope.userId), scope, id, entry.AttendanceBody.parse({ rows })));
  const get = (id: string, scope: Scope = firm) => run((tx) => svc.getTraining(tx, tenant, scope, id));
  const people = (id: string, scope: Scope = firm) => run((tx) => svc.trainingPeople(tx, tenant, scope, id));
  const rows = (params: string, scope: Scope = firm) =>
    run((tx) => svc.listTrainings(tx, scope, list.trainingConditions(tenant, scope, new URLSearchParams(params)), 1, 50));
  const told = async (userId: string) =>
    ((await q(sql`SELECT kind FROM notifications WHERE tenant_id = ${tenant}::uuid AND user_id = ${userId}::uuid ORDER BY created_at, id`)).rows as Array<{ kind: string }>).map((r) => r.kind);
  const wipe = () => q(sql`DELETE FROM team_trainings WHERE tenant_id = ${tenant}::uuid`);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    svc = await import("@/lib/trainings/service");
    entry = await import("@/lib/trainings/entry");
    list = await import("@/lib/trainings/list-filter");
    ist = await import("@/lib/dates/ist-input");
    await ensureStarterPackage(q, sql);
    for (const t of [tenant, other]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Training Firm', 'Training Firm', ${"ARN-TR-" + t.slice(0, 8)})`);
      await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status)
        SELECT ${t}::uuid, p.id, p.key, 'active' FROM packages p WHERE p.key = 'starter'`);
    }
    for (const [id, name] of [[north, "North"], [south, "South"]]) {
      await q(sql`INSERT INTO branches (id, tenant_id, name, code) VALUES (${id}::uuid, ${tenant}::uuid, ${name}, ${name})`);
    }
    const team: Array<[string, string, string | null, string, string, string]> = [
      [owner, tenant, null, "Owner", "owner", "active"],
      [head, tenant, north, "Head", "branch_head", "active"],
      [asha, tenant, north, "Asha", "rm", "active"],
      [bimal, tenant, south, "Bimal", "rm", "active"],
      [chetan, tenant, south, "Chetan", "ops", "active"],
      [left, tenant, north, "Left", "rm", "suspended"],
      [outsider, other, null, "Outsider", "owner", "active"],
    ];
    for (const [id, t, b, name, role, status] of team) {
      await q(sql`INSERT INTO users (id, tenant_id, branch_id, email, name, roles, status)
        VALUES (${id}::uuid, ${t}::uuid, ${b}::uuid, ${"tr-" + id.slice(0, 8) + "@t.in"}, ${name}, ARRAY[${role}]::text[], ${status})`);
    }
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [tenant, other]) {
      for (const table of ["team_training_files", "team_training_attendees", "team_trainings", "notifications", "audit_log", "subscriptions", "users", "branches"]) {
        await q(sql.raw(`DELETE FROM ${table} WHERE tenant_id = '${t}'`)).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
  });

  it("plans a training, tells its people, and cannot be marked before the day", async () => {
    const id = await add({ startsAt: ist.istDayInput(5), attendeeIds: [asha, bimal, owner] });
    expect(await get(id)).toMatchObject({ status: "planned", people: 3, attended: 0, durationMinutes: 120 });
    expect(await told(asha)).toEqual(["training.added"]);
    expect(await told(owner)).toEqual([]);
    await expect(mark(id, [{ userId: asha, attendance: "attended" }])).rejects.toMatchObject({ status: 400 });

    await edit(id, { startsAt: ist.istDayInput(6), attendeeIds: [asha, chetan] });
    expect(await told(asha)).toEqual(["training.added", "training.moved"]);
    expect(await told(chetan)).toEqual(["training.added"]);
    expect((await people(id)).map((p) => p.name)).toEqual(["Asha", "Chetan"]);

    await run((tx) => svc.setTrainingStatus(tx, as(owner), firm, id, "cancelled"));
    expect((await told(chetan)).at(-1)).toBe("training.cancelled");
    expect((await rows("view=upcoming")).total).toBe(0);
    await wipe();
  });

  it("records one already held in a single step, and refuses that for a future date", async () => {
    const before = (await told(asha)).length;
    const id = await add({ allAttended: true });
    expect(await get(id)).toMatchObject({ status: "completed", people: 2, attended: 2 });
    expect((await told(asha)).length).toBe(before);
    await expect(add({ allAttended: true, startsAt: ist.istDayInput(2) })).rejects.toThrow("has not been held yet");
    await expect(edit(id, { startsAt: ist.istDayInput(2) })).rejects.toThrow("cannot be in the future");
    await expect(run((tx) => svc.setTrainingStatus(tx, as(owner), firm, id, "cancelled"))).rejects.toThrow("cannot be cancelled");
    await wipe();
  });

  it("takes only active people of this firm", async () => {
    await expect(add({ attendeeIds: [left] })).rejects.toThrow("not in your active team");
    await expect(add({ attendeeIds: [outsider] })).rejects.toThrow("not in your active team");
  });

  it("is completed by marking it, and keeps a score only for someone who came", async () => {
    const id = await add();
    expect((await rows("view=unmarked")).rows.map((r) => r.id)).toEqual([id]);
    await mark(id, [
      { userId: asha, attendance: "attended", score: "82.5", certificateNo: "C-1" },
      { userId: bimal, attendance: "absent", score: "40", certificateNo: "C-2" },
    ]);
    expect(await get(id)).toMatchObject({ status: "completed", attended: 1, absent: 1 });
    expect(await people(id)).toMatchObject([
      { name: "Asha", attendance: "attended", score: 82.5, certificateNo: "C-1" },
      { name: "Bimal", attendance: "absent", score: null, certificateNo: null },
    ]);
    expect((await rows("view=unmarked")).total).toBe(0);

    await expect(edit(id, { attendeeIds: [asha] })).rejects.toThrow("Bimal's attendance is recorded");
    await edit(id, { attendeeIds: [asha, bimal, chetan] });
    // A late joiner is still to be marked, so the training shows up again.
    expect((await rows("view=unmarked")).rows.map((r) => r.id)).toEqual([id]);
    await wipe();
  });

  it("asks again when a repeating training is due, until the next one is set up", async () => {
    const id = await add({ startsAt: ist.istDayInput(-40), repeatMonths: "1", allAttended: true });
    const due = await get(id);
    expect(due?.nextDue).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await rows("view=due")).rows.map((r) => r.id)).toEqual([id]);

    const next = await add({ startsAt: ist.istDayInput(4), repeatMonths: "1", previousId: id });
    expect((await rows("view=due")).total).toBe(0);
    await run((tx) => svc.setTrainingStatus(tx, as(owner), firm, next, "cancelled"));
    expect((await rows("view=due")).total).toBe(1);
    await wipe();
  });

  it("shows a branch head their own people only, and never drops the others", async () => {
    const both = await add({ attendeeIds: [asha, bimal] });
    const southOnly = await add({ title: "South only", attendeeIds: [bimal] });
    expect((await rows("", branch)).rows.map((r) => r.id)).toEqual([both]);
    expect(await get(southOnly, branch)).toBeNull();
    expect((await people(both, branch)).map((p) => p.name)).toEqual(["Asha"]);
    expect(await get(both, branch)).toMatchObject({ people: 1 });
    expect((await rows("q=bimal", branch)).total).toBe(0);
    expect((await run((tx) => svc.teamOptions(tx, tenant, branch))).map((t) => t.name)).toEqual(["Asha", "Head"]);

    // Not theirs to change, but their own person's attendance is.
    await expect(edit(both, { attendeeIds: [asha] }, branch)).rejects.toMatchObject({ status: 403 });
    await expect(mark(both, [{ userId: bimal, attendance: "attended" }], branch)).rejects.toMatchObject({ status: 409 });
    await mark(both, [{ userId: asha, attendance: "attended" }], branch);

    // The owner adds someone of another branch to the branch head's training; the head's next save keeps them.
    const theirs = await add({ title: "Branch meet", attendeeIds: [asha] }, branch);
    await edit(theirs, { title: "Branch meet", attendeeIds: [asha, chetan] });
    await edit(theirs, { title: "Branch meet 2", attendeeIds: [asha, head] }, branch);
    expect((await people(theirs)).map((p) => p.name)).toEqual(["Asha", "Chetan", "Head"]);
    await wipe();
  });

  it("shows everyone else only their own place", async () => {
    const id = await add({ allAttended: true });
    await add({ title: "Not Asha's", attendeeIds: [bimal] });
    expect((await rows("", self(asha))).rows.map((r) => r.id)).toEqual([id]);
    expect((await people(id, self(asha))).map((p) => p.name)).toEqual(["Asha"]);
    expect((await run((tx) => svc.peopleSummary(tx, tenant, self(asha), bimal)))).toEqual([]);
    await expect(mark(id, [{ userId: asha, attendance: "attended" }], self(asha))).rejects.toMatchObject({ status: 403 });
    await wipe();
  });

  it("files a certificate under the person who adds it, and hides it from colleagues", async () => {
    const id = await add({ allAttended: true });
    const file = (userId: string | null, name: string, by: string) =>
      run((tx) => svc.addTrainingFile(tx, as(by), id, { userId, fileName: name, contentType: "application/pdf", sizeBytes: 10, storageKey: `x/${name}` }));
    expect(await run((tx) => svc.filePlace(tx, tenant, self(asha), id, bimal))).toEqual({ userId: asha });
    await expect(run((tx) => svc.filePlace(tx, tenant, self(chetan), id, null))).rejects.toMatchObject({ status: 404 });
    await expect(run((tx) => svc.filePlace(tx, tenant, branch, id, null))).rejects.toMatchObject({ status: 403 });

    await file(null, "sheet.pdf", owner);
    const cert = await file(asha, "asha.pdf", asha);
    const names = async (scope: Scope) => (await run((tx) => svc.trainingFiles(tx, tenant, scope, id))).map((f) => f.fileName);
    expect(await names(firm)).toEqual(["sheet.pdf", "asha.pdf"]);
    expect(await names(self(asha))).toEqual(["sheet.pdf", "asha.pdf"]);
    expect(await names(self(bimal))).toEqual(["sheet.pdf"]);
    await expect(run((tx) => svc.removeTrainingFile(tx, as(bimal), self(bimal), id, cert))).rejects.toMatchObject({ status: 404 });
    await run((tx) => svc.removeTrainingFile(tx, as(asha), self(asha), id, cert));
    expect(await names(firm)).toEqual(["sheet.pdf"]);
    await wipe();
  });

  it("opens each tile on exactly the rows it counts, and adds up the hours", async () => {
    // Held today, so it is this financial year whatever the date.
    const today = ist.istToday() + "T00:01";
    await add({ title: "Held", startsAt: today, allAttended: true });
    await add({ title: "To mark", startsAt: today });
    await add({ title: "Ahead", startsAt: ist.istDayInput(3) });
    await add({ title: "Old and due", startsAt: ist.istDayInput(-400), repeatMonths: "12", allAttended: true });
    for (const scope of [firm, branch, self(asha)]) {
      const stats = await run((tx) => svc.trainingStats(tx, tenant, scope));
      for (const v of entry.TRAINING_VIEWS) expect([scope.kind, v.value, (await rows(`view=${v.value}`, scope)).total]).toEqual([scope.kind, v.value, stats[v.value]]);
      expect(stats).toMatchObject({ all: 4, upcoming: 1, unmarked: 1, done: 1, due: 1, hours: scope.kind === "firm" ? 4 : 2 });
    }
    const year = await run((tx) => svc.peopleSummary(tx, tenant, firm));
    expect(year.find((p) => p.userId === asha)).toMatchObject({ attended: 1, hours: 2, missed: 0, upcoming: 1 });
    expect(year.find((p) => p.userId === chetan)).toMatchObject({ attended: 0, hours: null, lastOn: null });
    expect(year.some((p) => p.userId === left)).toBe(false);

    const af = JSON.stringify({ type: "group", op: "AND", children: [{ type: "predicate", field: { kind: "attr", path: "title" }, op: "contains", value: "ahead" }] });
    expect((await rows(new URLSearchParams({ af }).toString())).rows.map((r) => r.title)).toEqual(["Ahead"]);
    // Every field the Advanced filter offers works: a condition and its opposite
    // cover all four trainings (one the catalog cannot compile shows none).
    const { trainingCatalog } = await import("@/lib/filter/catalogs/training");
    for (const f of trainingCatalog.fields) {
      const ops = f.type === "boolean" ? ["is_true", "is_false"] : f.type === "string" ? ["is_empty", "is_not_empty"] : ["is_null", "is_not_null"];
      let total = 0;
      for (const op of ops) {
        const one = JSON.stringify({ type: "group", op: "AND", children: [{ type: "predicate", field: { kind: "attr", path: f.key }, op }] });
        total += (await rows(new URLSearchParams({ af: one }).toString())).total;
      }
      expect([f.key, total]).toEqual([f.key, 4]);
    }
    await wipe();
  });

  it("puts a training in its own people's calendar, not a colleague's", async () => {
    const { getCalendarItems } = await import("@/lib/calendar/items");
    await add({ title: "Calendar one", startsAt: ist.istDayInput(2), attendeeIds: [asha] });
    const titles = async (userId: string) => {
      const items = await run((tx) => getCalendarItems(tx, {
        fromIso: ist.istToday(), toIso: ist.istDayInput(10).slice(0, 10),
        // A manager's firm-wide calendar still holds only the trainings they are on.
        scope: { userId, tasksAll: true, leadsAll: true, investorsAll: true },
      }));
      return items.filter((i) => i.kind === "training").map((i) => i.title);
    };
    expect(await titles(asha)).toEqual(["Training: Calendar one"]);
    expect(await titles(bimal)).toEqual([]);
    await wipe();
  });

  it("answers the AMFI checklist only from what is recorded", async () => {
    const { AUTO_VERIFIERS } = await import("@/lib/compliance/ddq-autoverifiers");
    const check = (key: string) => run((tx) => AUTO_VERIFIERS[key](tx, tenant));
    expect((await check("reg_trainings")).verified).toBe(false);
    expect((await check("training_calendar")).verified).toBe(false);
    await add({ category: "product", startsAt: ist.istDayInput(9) });
    expect((await check("reg_trainings")).verified).toBe(false);
    expect((await check("training_calendar")).verified).toBe(true);
    await add({ allAttended: true });
    expect(await check("reg_trainings")).toEqual({ verified: true, reason: "1 regulatory training recorded in the last 12 months." });
    await wipe();
  });

  it("keeps a deleted training out of everything, and one firm out of another", async () => {
    const id = await add({ allAttended: true });
    expect(await run((tx) => svc.getTraining(tx, other, { kind: "firm", userId: outsider }, id), other)).toBeNull();
    expect(Number(((await run((tx) => tx.execute(sql`SELECT count(*)::int AS n FROM team_training_attendees WHERE training_id = ${id}::uuid AND tenant_id = ${other}::uuid`), other)).rows[0] as { n: number }).n)).toBe(0);
    await run((tx) => svc.deleteTraining(tx, as(owner), firm, id));
    expect(await get(id)).toBeNull();
    expect((await run((tx) => svc.peopleSummary(tx, tenant, firm))).find((p) => p.userId === asha)).toMatchObject({ attended: 0 });
  });
});
