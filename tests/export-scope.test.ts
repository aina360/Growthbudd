/**
 * Every Excel / CSV export holds only rows its list page would show the same
 * viewer (src/lib/export/modules/*).
 *
 * Until 2026-12-10 several exports carried a hand-written copy of their page's
 * rule and missed the client scope the page gained later, so a person whose
 * owner had limited them to "their own clients" could download a colleague's
 * clients' SIPs, plans, claims, tickets and tasks. The viewer here is exactly
 * that person: an RM with customised permissions (which switches the data wall
 * on for them whatever the firm's setting), the firm-wide capability of every
 * module, and only `investor.view.assigned` for clients.
 *
 * Needs a migrated Postgres (TEST_DATABASE_URL, as CI). Everything is seeded
 * in one transaction that is rolled back.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SessionUser } from "@/lib/auth/session";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe("export column masks", () => {
  // The registry pulls in most of the app: slow to load when the whole suite runs.
  let maskedColumn: typeof import("@/lib/export/run").maskedColumn;
  let EXPORT_MODULES: typeof import("@/lib/export/registry").EXPORT_MODULES;
  beforeAll(async () => {
    ({ maskedColumn } = await import("@/lib/export/run"));
    ({ EXPORT_MODULES } = await import("@/lib/export/registry"));
  }, 120_000);

  it("blanks a masked column, and hides it when nobody defined the mask", () => {
    const render = (s: SQL) => new PgDialect().sqlToQuery(s).sql;
    const col = { key: "client", label: "Client", sql: sql`i.name` };
    expect(render(maskedColumn(col, {}))).toBe("i.name");
    expect(render(maskedColumn({ ...col, mask: "client" }, { client: sql`i.ok` }))).toBe("CASE WHEN i.ok THEN i.name END");
    expect(render(maskedColumn({ ...col, mask: "client" }, {}))).toBe("CASE WHEN FALSE THEN i.name END");
  });

  it("every mask a column names is one its module defines", async () => {
    const owner = { userId: randomUUID(), tenantId: randomUUID(), roles: ["owner"], email: "", name: "" } as SessionUser;
    for (const mod of Object.values(EXPORT_MODULES)) {
      const used = new Set(mod.columns.map((c) => c.mask).filter(Boolean) as string[]);
      const defined = mod.masks ? Object.keys(await mod.masks({} as any, owner)) : [];
      for (const m of used) expect(defined, `${mod.key}: ${m}`).toContain(m);
    }
  });
});

describe("clients who left", () => {
  it("are hidden by the list and its export under the same conditions", async () => {
    const { hidesExitedClients } = await import("@/lib/investors/list-filters");
    const af = JSON.stringify({ type: "group", op: "AND", children: [{ type: "predicate", field: { kind: "attr", path: "status" }, op: "in", value: ["closed"] }] });
    expect(hidesExitedClients({})).toBe(true);
    expect(hidesExitedClients({ segment: "HNI" })).toBe(true);
    expect(hidesExitedClients({ exited: "1" })).toBe(false);
    expect(hidesExitedClients({ status: "closed" })).toBe(false);
    expect(hidesExitedClients({ q: "shah" })).toBe(false);
    expect(hidesExitedClients({ af })).toBe(false);
  });
});

describe.skipIf(!TEST_DB)("exports keep to what the list shows (behavioral)", () => {
  const ROLLBACK = new Error("rollback");
  let finish: () => void = () => {};
  let txDone: Promise<unknown> = Promise.resolve();
  let tx: any;
  let mods: Record<string, import("@/lib/export/types").ExportModule>;
  let selectExportRows: typeof import("@/lib/export/run").selectExportRows;

  const T = randomUUID(), BR1 = randomUUID(), BR2 = randomUUID();
  const me = randomUUID(), other = randomUUID(), boss = randomUUID(), head = randomUUID();
  // Mine, a colleague's, mine but left, mine but in the Trash.
  const A = randomUUID(), B = randomUUID(), LEFT = randomUUID(), TRASH = randomUUID();
  const LA = randomUUID(), LB = randomUUID();

  const base = { tenantId: T, email: "t@example.test", name: "Test" };
  const owner: SessionUser = { ...base, userId: boss, roles: ["owner"] };
  /** Own clients only, every module firm-wide. */
  const rm: SessionUser = {
    ...base, userId: me, roles: ["rm"],
    permissions: [
      "investor.view.assigned", "lead.view.assigned", "data.export", "investor.bulk_export",
      "transactions.view", "reports.business", "financial_plan.view", "proposal.view", "compliance.view",
      "task.view.all", "review_meeting.manage.all", "service_request.view.all", "dashboard.view.owner", "insurance.view",
    ],
  };
  /** "View all clients" ticked for them by name, which lifts the branch lock (lib/leads/access.ts). */
  const branchHead: SessionUser = {
    ...base, userId: head, branchId: BR1, roles: ["branch_head"],
    permissions: ["investor.view.all", "data.export"],
  };

  const ins = async (table: string, row: Record<string, unknown>) => {
    const id = (row.id as string) ?? randomUUID();
    const all: Record<string, unknown> = { id, tenant_id: T, ...row };
    if (table === "tenants") delete all.tenant_id;
    const keys = Object.keys(all);
    await tx.execute(sql`INSERT INTO ${sql.raw(table)} (${sql.raw(keys.join(", "))}) VALUES (${sql.join(keys.map((k) => sql`${all[k]}`), sql`, `)})`);
    return id;
  };

  /** The labels of the rows this viewer exports, sorted. */
  const got = async (key: string, who: SessionUser, label: string, params = "") => {
    const rows = await selectExportRows(tx, who, mods[key], [{ key: "x", label: "x", sql: sql.raw(label) }], new URLSearchParams(params));
    return rows.map((r) => String(r.c0)).sort();
  };
  /** Chosen columns of the export, as the file would carry them. */
  const cells = async (key: string, who: SessionUser, fields: string[], params = "") => {
    const picked = mods[key].columns.filter((c) => fields.includes(c.key));
    const rows = await selectExportRows(tx, who, mods[key], picked, new URLSearchParams(params));
    return rows.map((r) => Object.fromEntries(picked.map((c, i) => [c.key, r[`c${i}`]])));
  };
  const af = (path: string, op: string, value: unknown) =>
    "af=" + encodeURIComponent(JSON.stringify({ type: "group", op: "AND", children: [{ type: "predicate", field: { kind: "attr", path }, op, value }] }));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    const { withSystem } = await import("@/db/client");
    mods = (await import("@/lib/export/registry")).EXPORT_MODULES;
    ({ selectExportRows } = await import("@/lib/export/run"));

    // One transaction for the whole file, held open until afterAll.
    const release = new Promise<void>((r) => { finish = r; });
    await new Promise<void>((ready, fail) => {
      txDone = withSystem(async (t) => { tx = t; ready(); await release; throw ROLLBACK; })
        .catch((e) => { if (e !== ROLLBACK) fail(e); });
    });

    await ins("tenants", { id: T, legal_name: "Export scope", display_name: "Export scope", arn: `ARN-${T.slice(0, 8)}` });
    await ins("branches", { id: BR1, name: "One", code: "ONE" });
    await ins("branches", { id: BR2, name: "Two", code: "TWO" });
    for (const [id, n] of [[me, "Me"], [other, "Other"], [boss, "Boss"], [head, "Head"]]) await ins("users", { id, name: n, email: `${id}@example.test` });
    await ins("investors", { id: A, name: "Mine", rm_id: me, branch_id: BR1, status: "active", phone: "9000000001" });
    await ins("investors", { id: B, name: "Theirs", rm_id: other, branch_id: BR2, status: "active", phone: "9000000002" });
    await ins("investors", { id: LEFT, name: "Left", rm_id: me, branch_id: BR1, status: "exited" });
    await ins("investors", { id: TRASH, name: "Trashed", rm_id: me, branch_id: BR1, status: "active", deleted_at: new Date().toISOString() });
    await ins("leads", { id: LA, name: "My lead", owner_id: me });
    await ins("leads", { id: LB, name: "Their lead", owner_id: other });
  }, 120_000);

  afterAll(async () => { finish(); await txDone; });

  it("clients: own clients, and a client who left only when asked", async () => {
    expect(await got("clients", rm, "investors.name")).toEqual(["Mine"]);
    expect(await got("clients", rm, "investors.name", "exited=1")).toEqual(["Left", "Mine"]);
    expect(await got("clients", owner, "investors.name")).toEqual(["Mine", "Theirs"]);
  });

  it("SIP book: a SIP I own on a colleague's client is not mine to export", async () => {
    await ins("sips", { investor_id: A, amount: 1000, scheme_name: "a", rm_id: me });
    await ins("sips", { investor_id: A, amount: 1000, scheme_name: "a-ended", rm_id: me, status: "stopped", remarks: "CAMS: Ceased" });
    await ins("sips", { investor_id: B, amount: 1000, scheme_name: "b", rm_id: me });
    expect(await got("sips", rm, "sips.scheme_name")).toEqual(["a", "a-ended"]);
    expect(await got("sips", owner, "sips.scheme_name")).toEqual(["a", "a-ended", "b"]);
    expect(await got("sips", owner, "sips.scheme_name", "reg=ended")).toEqual(["a-ended"]);
    expect(await got("sips", rm, "sips.scheme_name", af("scheme_name", "contains", "ended"))).toEqual(["a-ended"]);
  });

  it("SIP rejections: assigned to me is not enough", async () => {
    await ins("sip_rejections", { investor_id: A, rejection_date: "2026-11-01", rejection_amount: 10, scheme_name: "a" });
    await ins("sip_rejections", { investor_id: B, rejection_date: "2026-11-01", rejection_amount: 10, scheme_name: "b", assigned_rm_id: me });
    expect(await got("sip-rejections", rm, "r.scheme_name")).toEqual(["a"]);
    expect(await got("sip-rejections", owner, "r.scheme_name")).toEqual(["a", "b"]);
  });

  it("transactions: own clients", async () => {
    await ins("transactions", { investor_id: A, type: "purchase", direction: "inflow", scheme_name: "a" });
    await ins("transactions", { investor_id: B, type: "purchase", direction: "inflow", scheme_name: "b" });
    expect(await got("transactions", rm, "transactions.scheme_name")).toEqual(["a"]);
    expect(await got("transactions", owner, "transactions.scheme_name")).toEqual(["a", "b"]);
  });

  it("business entries: my bookings and my clients'", async () => {
    await ins("business_entries", { client_name: "a-by-other", investor_id: A, rm_id: other, business_date: "2026-11-01" });
    await ins("business_entries", { client_name: "b-by-me", investor_id: B, rm_id: me, business_date: "2026-11-01" });
    await ins("business_entries", { client_name: "b-by-other", investor_id: B, rm_id: other, business_date: "2026-11-01" });
    expect(await got("business-entries", rm, "be.client_name")).toEqual(["a-by-other", "b-by-me"]);
    expect(await got("business-entries", owner, "be.client_name")).toEqual(["a-by-other", "b-by-me", "b-by-other"]);
  });

  it("goals: own clients only; a ticked 'View all clients' lifts the branch lock", async () => {
    const g = { category: "retirement", target_amount: 100, target_date: "2040-01-01" };
    await ins("goals", { ...g, investor_id: A, name: "a" });
    await ins("goals", { ...g, investor_id: B, name: "b" });
    expect(await got("goals", rm, "g.name")).toEqual(["a"]);
    expect(await got("goals", branchHead, "g.name")).toEqual(["a", "b"]);
    expect(await got("goals", owner, "g.name")).toEqual(["a", "b"]);
  });

  it("financial plans: preparing a plan does not open someone else's client", async () => {
    await ins("financial_plans", { plan_number: "a", investor_id: A, prepared_by_user_id: me });
    await ins("financial_plans", { plan_number: "b", investor_id: B, prepared_by_user_id: me });
    await ins("financial_plans", { plan_number: "la", lead_id: LA, prepared_by_user_id: me });
    await ins("financial_plans", { plan_number: "lb", lead_id: LB, prepared_by_user_id: me });
    expect(await got("financial-plans", rm, "fp.plan_number")).toEqual(["a", "la"]);
    expect(await got("financial-plans", owner, "fp.plan_number")).toEqual(["a", "b", "la", "lb"]);
    expect(await got("financial-plans", rm, "fp.plan_number", "q=zzz")).toEqual([]);
  });

  it("proposals: a manager's keep to recipients they may see", async () => {
    const p = { recipient_type: "investor", recipient_name: "x", title: "x", status: "draft" };
    await ins("proposals", { ...p, proposal_number: "a", investor_id: A, prepared_by_user_id: other });
    await ins("proposals", { ...p, proposal_number: "b", investor_id: B, prepared_by_user_id: other });
    expect(await got("proposals", rm, "p.proposal_number")).toEqual(["a"]);
    expect(await got("proposals", owner, "p.proposal_number")).toEqual(["a", "b"]);
    // Without "every proposal": only the ones they prepared, as before.
    const plain = { ...rm, permissions: rm.permissions!.filter((x) => x !== "compliance.view") };
    expect(await got("proposals", plain, "p.proposal_number")).toEqual([]);
  });

  it("tasks: mine, or about my clients — and a colleague's client is not named", async () => {
    const t = { type: "follow_up" };
    await ins("tasks", { ...t, subject_type: "investor", subject_id: A, title: "a", assignee_id: other, priority: "high" });
    await ins("tasks", { ...t, subject_type: "investor", subject_id: B, title: "b", assignee_id: other });
    await ins("tasks", { ...t, subject_type: "investor", subject_id: B, title: "b-mine", assignee_id: me, meta: JSON.stringify({ infoRequest: { askedToId: me } }) });
    await ins("tasks", { ...t, subject_type: "lead", subject_id: LB, title: "lb-mine", assignee_id: me });
    expect(await got("tasks", rm, "tasks.title")).toEqual(["a", "b-mine", "lb-mine"]);
    expect(await got("tasks", owner, "tasks.title")).toEqual(["a", "b", "b-mine", "lb-mine"]);
    expect(await got("tasks", rm, "tasks.title", "flag=awaiting_my_reply")).toEqual(["b-mine"]);
    expect(await got("tasks", rm, "tasks.title", af("title", "contains", "b"))).toEqual(["b-mine", "lb-mine"]);

    const mine = await cells("tasks", rm, ["title", "client", "lead"]);
    expect(mine).toContainEqual({ title: "a", client: "Mine", lead: null });
    expect(mine).toContainEqual({ title: "b-mine", client: null, lead: null });
    expect(mine).toContainEqual({ title: "lb-mine", client: null, lead: null });
    expect(await cells("tasks", owner, ["title", "client", "lead"])).toContainEqual({ title: "b-mine", client: "Theirs", lead: null });
  });

  it("meetings: mine, or with my clients", async () => {
    const m = { meeting_type: "portfolio_review", meeting_date: "2026-11-01T10:00:00Z", meeting_mode: "in_person" };
    await ins("review_meetings", { ...m, investor_id: A, rm_id: other, discussion_points: "a" });
    await ins("review_meetings", { ...m, investor_id: B, rm_id: other, discussion_points: "b" });
    await ins("review_meetings", { ...m, investor_id: B, rm_id: me, discussion_points: "b-mine" });
    expect(await got("meetings", rm, "m.discussion_points")).toEqual(["a", "b-mine"]);
    expect(await got("meetings", owner, "m.discussion_points")).toEqual(["a", "b", "b-mine"]);
  });

  it("service requests: mine, or about my clients — and a colleague's client is blank", async () => {
    const s = { type: "other", status: "open" };
    await ins("service_requests", { ...s, ticket_no: "a", subject: "a", investor_id: A, assigned_to_user_id: other });
    await ins("service_requests", { ...s, ticket_no: "b", subject: "b", investor_id: B, assigned_to_user_id: other });
    await ins("service_requests", { ...s, ticket_no: "b-mine", subject: "b", investor_id: B, assigned_to_user_id: me });
    expect(await got("service-requests", rm, "sr.ticket_no")).toEqual(["a", "b-mine"]);
    expect(await got("service-requests", owner, "sr.ticket_no")).toEqual(["a", "b", "b-mine"]);

    const f = ["ticket", "client", "client_phone", "client_rm", "branch"];
    const mine = await cells("service-requests", rm, f);
    expect(mine).toContainEqual({ ticket: "a", client: "Mine", client_phone: "9000000001", client_rm: "Me", branch: "One" });
    expect(mine).toContainEqual({ ticket: "b-mine", client: null, client_phone: null, client_rm: null, branch: null });
    expect(await cells("service-requests", owner, f)).toContainEqual({ ticket: "b-mine", client: "Theirs", client_phone: "9000000002", client_rm: "Other", branch: "Two" });
  });

  it("activity log: mine, or about my clients", async () => {
    await ins("activities", { subject_type: "investor", subject_id: A, owner_user_id: other, subject: "a", kind: "call" });
    await ins("activities", { subject_type: "investor", subject_id: B, owner_user_id: other, subject: "b", kind: "call" });
    await ins("activities", { subject_type: "investor", subject_id: B, owner_user_id: me, subject: "b-mine", kind: "call" });
    expect(await got("activities", rm, "a.subject")).toEqual(["a", "b-mine"]);
    expect(await got("activities", owner, "a.subject")).toEqual(["a", "b", "b-mine"]);
  });

  it("discovery: the page's scope and search, without clients in the Trash", async () => {
    await ins("financial_discoveries", { subject_type: "investor", subject_id: A, title: "a" });
    await ins("financial_discoveries", { subject_type: "investor", subject_id: B, title: "b" });
    await ins("financial_discoveries", { subject_type: "investor", subject_id: TRASH, title: "trash" });
    await ins("financial_discoveries", { subject_type: "lead", subject_id: LB, title: "lb" });
    expect(await got("discovery", rm, "fd.title")).toEqual(["a"]);
    expect(await got("discovery", owner, "fd.title")).toEqual(["a", "b", "lb"]);
    expect(await got("discovery", owner, "fd.title", "q=their+lead")).toEqual(["lb"]);
    expect(await got("discovery", owner, "fd.title", "q=100%25")).toEqual([]);
  });

  it("risk profiles: the page's search", async () => {
    expect(await got("risk-profiles", rm, "i.name")).toEqual(["Mine"]);
    expect(await got("risk-profiles", owner, "i.name", "q=their")).toEqual(["Theirs"]);
  });

  it("insurance: a policy I sold to a colleague's client stays off my register", async () => {
    const p = { insurer: "x", policy_type: "term", status: "active", next_premium_due_date: new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10) };
    await ins("insurance_policies", { ...p, investor_id: A, plan_name: "a", sold_by_user_id: me });
    await ins("insurance_policies", { ...p, investor_id: B, plan_name: "b", sold_by_user_id: me });
    for (const key of ["insurance", "insurance-renewals"]) {
      expect(await got(key, rm, "p.plan_name"), key).toEqual(["a"]);
      expect(await got(key, owner, "p.plan_name"), key).toEqual(["a", "b"]);
    }
  });

  it("claims: my clients', and an unlinked claim only when it is mine", async () => {
    await ins("insurance_claims", { proposer_name: "a", investor_id: A });
    await ins("insurance_claims", { proposer_name: "b", investor_id: B, rm_id: me });
    await ins("insurance_claims", { proposer_name: "unlinked-mine", rm_id: me });
    await ins("insurance_claims", { proposer_name: "unlinked", rm_id: other });
    expect(await got("insurance-claims", rm, "c.proposer_name")).toEqual(["a", "unlinked-mine"]);
    expect(await got("insurance-claims", owner, "c.proposer_name")).toEqual(["a", "b", "unlinked", "unlinked-mine"]);
  });

  it("fixed deposits and expected inflows follow the client", async () => {
    const f = { deposit_date: "2026-11-01", maturity_date: "2027-11-01", principal: 100, interest_rate: 7 };
    await ins("fixed_deposits", { ...f, investor_id: A, issuer: "a" });
    await ins("fixed_deposits", { ...f, investor_id: B, issuer: "b" });
    expect(await got("fixed-deposits", rm, "f.issuer")).toEqual(["a"]);
    await ins("expected_inflows", { investor_id: A, expected_on: "2027-01-01" });
    await ins("expected_inflows", { investor_id: B, expected_on: "2027-01-01" });
    expect(await got("expected-inflows", rm, "i.name")).toEqual(["Mine"]);
  });

  it("expected inflows: the open pipeline, unless the filter asks about the status", async () => {
    await ins("expected_inflows", { investor_id: A, expected_on: "2026-10-01", status: "invested", notes: "done" });
    expect(await got("expected-inflows", rm, "ei.status")).toEqual(["expected"]);
    expect(await got("expected-inflows", rm, "ei.notes", af("status", "in", ["invested"]))).toEqual(["done"]);
  });

  it("the Advanced filter narrows these lists' exports, and never past the viewer's clients", async () => {
    await ins("templates", { name: "Hello", key: "hello", channel: "email" });
    await ins("templates", { name: "Bye", key: "bye", channel: "email" });
    // Both seeded rows (mine, a colleague's) match the first filter; none the second.
    const cases: Array<[string, string, string, string[], string]> = [
      ["fixed-deposits", "f.issuer", "issuer", ["a"], "view=all"],
      ["insurance-renewals", "p.plan_name", "plan_name", ["a"], "bucket=this_week"],
      ["insurance-claims", "c.proposer_name", "proposer_name", ["a", "unlinked-mine"], ""],
      ["risk-profiles", "i.name", "name", ["Mine"], "filter=not_profiled"],
    ];
    for (const [key, label, field, mine, view] of cases) {
      expect(await got(key, rm, label, `${view}&${af(field, "is_not_empty", undefined)}`), key).toEqual(mine);
      expect(await got(key, owner, label, `${view}&${af(field, "contains", "zzz")}`), key).toEqual([]);
    }
    expect(await got("templates", owner, "t.name", af("name", "contains", "Hel"))).toEqual(["Hello"]);
  });

  it("every export's columns are valid SQL for a restricted viewer", async () => {
    for (const mod of Object.values(mods)) {
      if (!mod.canView(rm)) continue;
      await expect(selectExportRows(tx, rm, mod, mod.columns, new URLSearchParams()), mod.key).resolves.toBeInstanceOf(Array);
    }
  });
});
