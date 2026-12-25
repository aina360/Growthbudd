/**
 * Company Master against the database: companies and their employees, a change
 * of company keeping the history, meetings and tasks linked to a person, that
 * one firm never sees another's, and that migration 0411 switches it on for
 * Akshar Invest's ARN alone.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureStarterPackage } from "./helpers/starter-package";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("company master against the database", () => {
  const tenant = crypto.randomUUID();
  const other = crypto.randomUUID();
  const owner = crypto.randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let svc: typeof import("@/lib/company-master/service");
  let entry: typeof import("@/lib/company-master/entry");

  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));
  const actor = { tenantId: tenant, userId: owner };
  const session = { tenantId: tenant, userId: owner, roles: ["owner"], permissions: null, branchId: null, name: "Owner", email: "o@t.in" } as any;
  const run = <T>(fn: (tx: Parameters<Parameters<typeof withTenant>[1]>[0]) => Promise<T>) => withTenant(tenant, fn, { userId: owner });
  const company = (input: Record<string, unknown>) => run((tx) => svc.createCompany(tx, actor, entry.CompanyBody.parse(input)));
  const person = (input: Record<string, unknown>) => run((tx) => svc.createPerson(tx, actor, entry.PersonBody.parse(input)));

  let hdfc = "";
  let bank = "";
  let raj = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    svc = await import("@/lib/company-master/service");
    entry = await import("@/lib/company-master/entry");
    await ensureStarterPackage(q, sql);
    for (const t of [tenant, other]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Company Firm', 'Company Firm', ${"ARN-CM-" + t.slice(0, 8)})`);
    }
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${owner}::uuid, ${tenant}::uuid, ${"cm-" + owner.slice(0, 8) + "@t.in"}, 'Owner', ARRAY['owner']::text[], 'active')`);
    await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status, feature_flags_override)
      SELECT ${tenant}::uuid, p.id, p.key, 'active', '{"companyMaster": true}'::jsonb FROM packages p WHERE p.key = 'starter'`);
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [tenant, other]) {
      for (const table of ["company_contact_notes", "company_contact_moves", "company_contacts", "company_master", "review_meetings", "tasks", "audit_log", "subscriptions", "users"]) {
        await q(sql.raw(`DELETE FROM ${table} WHERE tenant_id = '${t}'`)).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
  });

  it("adds companies of each type, one per name", async () => {
    hdfc = (await company({ companyType: "amc", name: "HDFC Mutual Fund", associatedSince: "2020-04-01" })).id;
    bank = (await company({ companyType: "bank", name: "Axis Bank", city: "Ahmedabad" })).id;
    await expect(company({ companyType: "other", name: "hdfc mutual fund" })).rejects.toMatchObject({ status: 409 });
    const list = await run((tx) => svc.listCompanies(tx, tenant, { type: null, q: "" }));
    expect(list.rows.map((r) => r.name)).toEqual(["Axis Bank", "HDFC Mutual Fund"]);
    expect(list.counts).toEqual({ amc: 1, bank: 1 });
    expect((await run((tx) => svc.getCompany(tx, tenant, hdfc)))?.associatedSince).toBe("2020-04-01");
  });

  it("adds employees, finds them by name or number, and refuses the same person twice", async () => {
    raj = (await person({ companyId: hdfc, name: "Raj Shah", designation: "RM", mobile: "+91 98765 43210", branch: "Navrangpura", department: "Sales", joinedOn: "2024-01-15" })).id;
    await person({ companyId: hdfc, name: "Meera Desai", email: "meera@hdfc.in" });
    await expect(person({ companyId: bank, name: "raj shah", mobile: "98765 43210" })).rejects.toMatchObject({ status: 409 });
    const found = await run((tx) => svc.listCompanies(tx, tenant, { type: null, q: "9876543210" }));
    expect(found.rows.map((r) => r.id)).toEqual([hdfc]);
    expect((await run((tx) => svc.searchPeople(tx, tenant, { type: null, q: "raj" }))).map((p) => p.id)).toEqual([raj]);
    expect((await run((tx) => svc.companyPeople(tx, tenant, hdfc))).map((p) => p.name)).toEqual(["Meera Desai", "Raj Shah"]);
  });

  it("saves a company with several employees, or nothing", async () => {
    const save = (name: string, people: Array<Record<string, unknown>>) => {
      const { people: list, ...details } = entry.CompanyWithPeopleBody.parse({ companyType: "other", name, people });
      return run((tx) => svc.createCompanyWithPeople(tx, actor, details, list));
    };
    const made = await save("Courier Partner", [{ name: "Anil Mehta" }, { name: "Sana Khan", department: "Service" }]);
    expect((await run((tx) => svc.companyPeople(tx, tenant, made.id))).map((p) => p.name)).toEqual(["Anil Mehta", "Sana Khan"]);
    // Raj Shah is already at HDFC: the whole save is refused, company included.
    await expect(save("Second Partner", [{ name: "New Person" }, { name: "Raj Shah", mobile: "9876543210" }])).rejects.toMatchObject({ status: 409 });
    const found = await run((tx) => svc.listCompanies(tx, tenant, { type: null, q: "Second Partner" }));
    expect(found.rows).toEqual([]);
  });

  it("keeps the old company as history when someone changes company", async () => {
    const move = (input: Record<string, unknown>) => run((tx) => svc.movePerson(tx, actor, raj, entry.MoveBody.parse(input)));
    await expect(move({ companyId: hdfc, movedOn: "2026-12-01" })).rejects.toMatchObject({ status: 400 });
    await expect(move({ companyId: bank, movedOn: "2023-12-01" })).rejects.toMatchObject({ status: 400 });
    const now = await move({ companyId: bank, movedOn: "2026-12-01", designation: "Branch Manager", mobile: "9876543210" });
    expect(now).toMatchObject({ companyId: bank, designation: "Branch Manager", branch: null, joinedOn: "2026-12-01" });

    const history = await run((tx) => svc.personHistory(tx, tenant, raj));
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      companyName: "HDFC Mutual Fund", designation: "RM", branch: "Navrangpura", department: "Sales", fromDate: "2024-01-15", toDate: "2026-12-01",
    });
    expect((await run((tx) => svc.companyLeavers(tx, tenant, hdfc))).map((m) => [m.personName, m.nowAt])).toEqual([["Raj Shah", "Axis Bank"]]);
  });

  it("shows their meetings, tasks and notes", async () => {
    const { createMeeting, MeetingCreateBody } = await import("@/lib/review-meetings/create");
    const body = MeetingCreateBody.parse({
      withName: "typed by the browser", companyContactId: raj, category: "new", meetingType: "other",
      meetingDate: "2030-01-05T05:00:00.000Z", meetingMode: "office",
    });
    await run((tx) => createMeeting(tx, session, body, { clientMeta: {} as any }));
    const named = await q(sql`SELECT with_name FROM review_meetings WHERE tenant_id = ${tenant}::uuid AND company_contact_id = ${raj}::uuid`);
    expect((named.rows[0] as { with_name: string }).with_name).toBe("Raj Shah (Axis Bank)");

    await q(sql`INSERT INTO tasks (tenant_id, subject_type, type, title, assignee_id, created_by_id, company_contact_id)
      VALUES (${tenant}::uuid, 'internal', 'follow_up', 'Call Raj', ${owner}::uuid, ${owner}::uuid, ${raj}::uuid)`);
    await run((tx) => svc.addNote(tx, actor, raj, "Prefers calls after 4 pm"));

    const work = await run((tx) => svc.personWork(tx, session, raj));
    expect(work.meetings).toHaveLength(1);
    expect(work.tasks?.map((t) => [t.title, t.type, t.assignee])).toEqual([["Call Raj", "follow_up", "Owner"]]);
    const notes = await run((tx) => svc.personNotes(tx, tenant, raj));
    expect(notes.map((n) => [n.body, n.createdByName])).toEqual([["Prefers calls after 4 pm", "Owner"]]);
    await run((tx) => svc.deleteNote(tx, actor, raj, notes[0].id));
    expect(await run((tx) => svc.personNotes(tx, tenant, raj))).toEqual([]);
  });

  it("removes a company only once nobody works there", async () => {
    await expect(run((tx) => svc.deleteCompany(tx, actor, hdfc))).rejects.toMatchObject({ status: 409 });
    const [meera] = await run((tx) => svc.companyPeople(tx, tenant, hdfc));
    await run((tx) => svc.deletePerson(tx, actor, meera.id));
    await run((tx) => svc.deleteCompany(tx, actor, hdfc));
    expect(await run((tx) => svc.getCompany(tx, tenant, hdfc))).toBeNull();
    // The history still names the company that was removed.
    expect((await run((tx) => svc.personHistory(tx, tenant, raj)))[0].companyName).toBe("HDFC Mutual Fund");
  });

  it("another firm sees none of it", async () => {
    await withTenant(other, async (tx) => {
      expect(await svc.getCompany(tx, other, bank)).toBeNull();
      expect(await svc.getPerson(tx, other, raj)).toBeNull();
      expect(await svc.companyOptions(tx, other)).toEqual([]);
      // Row-level security alone, without the tenant condition the service adds.
      const bypass = await tx.execute(sql`SELECT rolsuper OR rolbypassrls AS yes FROM pg_roles WHERE rolname = current_user`);
      if (!(bypass.rows[0] as { yes: boolean }).yes) {
        expect((await tx.execute(sql`SELECT id FROM company_contacts WHERE id = ${raj}::uuid`)).rows).toHaveLength(0);
      }
    });
  });

  it("migration 0411 switches it on for ARN 110756 only, keeping the firm's other flags", async () => {
    const akshar = crypto.randomUUID();
    const longer = crypto.randomUUID(); // an ARN that merely contains the digits
    // A stand-in number: other test files use the real ARN and run side by side.
    const digits = "660110756";
    const firms: [string, string][] = [[akshar, `ARN-${digits}`], [longer, `ARN-${digits}1`]];
    try {
      for (const [id, arn] of firms) {
        await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${id}::uuid, 'Company Switch T', 'Company Switch T', ${arn})`);
        await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status, feature_flags_override)
          SELECT ${id}::uuid, p.id, p.key, 'active', '{"courierRegister": true}'::jsonb FROM packages p WHERE p.key = 'starter'`);
      }
      const file = readFileSync(join(__dirname, "../drizzle/migrations/0411_company_master.sql"), "utf8");
      // The switch-on only: the tables above it are already there.
      const switchOn = file.slice(file.indexOf("SELECT set_config('app.is_platform_admin'")).replace("'110756'", `'${digits}'`);
      for (let pass = 0; pass < 2; pass++) await withSystem((tx) => tx.execute(sql.raw(switchOn)));

      const flags = await q(sql`SELECT tenant_id, feature_flags_override AS f FROM subscriptions WHERE tenant_id IN (${akshar}::uuid, ${longer}::uuid)`);
      const of = (id: string) => (flags.rows as { tenant_id: string; f: unknown }[]).find((r) => r.tenant_id === id)?.f;
      expect(of(akshar)).toEqual({ courierRegister: true, companyMaster: true });
      expect(of(longer)).toEqual({ courierRegister: true });
    } finally {
      for (const [id] of firms) {
        await q(sql`DELETE FROM subscriptions WHERE tenant_id = ${id}::uuid`).catch(() => {});
        await q(sql`DELETE FROM tenants WHERE id = ${id}::uuid`).catch(() => {});
      }
    }
  });
});
