/**
 * Zoho write-back (We Care): the pure mapping rules, and — with a database —
 * the whole tick against a fake Zoho that behaves as the v8 docs say (list reads
 * never return subform rows, an unsent subform row is kept, _delete removes one).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mapTask, mergeSubform, requestFor, type MapCtx, type TaskRow } from "@/lib/integrations/zoho/writeback/maps";
import { mmss, sameValue, splitName, zDate, zDateTime } from "@/lib/integrations/zoho/writeback/values";

describe("values", () => {
  it("writes dates and times as India's", () => {
    expect(zDate("2026-12-09T20:00:00Z")).toBe("2026-12-10");
    expect(zDateTime("2026-12-09T20:00:00Z")).toBe("2026-12-10T01:30:00+05:30");
  });
  it("splits a name for Zoho's mandatory last name", () => {
    expect(splitName("Rajesh Kumar Shah")).toEqual({ First_Name: "Rajesh Kumar", Last_Name: "Shah" });
    expect(splitName("Asha")).toEqual({ Last_Name: "Asha" });
    expect(mmss(74)).toBe("01:14");
  });
  it("reads the same value through spelling differences", () => {
    expect(sameValue("Mobile", "+91 98250 12345", "9825012345")).toBe(true);
    expect(sameValue("Owner", { id: "7", name: "X" }, { id: "7" })).toBe(true);
    expect(sameValue("Start", "2026-12-10T10:30:00+05:30", "2026-12-10T10:30:45+05:30")).toBe(true);
    expect(sameValue("City", " surat ", "Surat")).toBe(true);
    expect(sameValue("City", "Surat", "Navsari")).toBe(false);
  });
});

describe("mergeSubform", () => {
  const row = (id: string, scheme: string, amount: number | null, extra = {}) => ({ id, Scheme: { id: scheme }, Purchase_Redemption: "Purchase", Purchase_Amount: amount, ...extra });
  const our = (scheme: string | undefined, amount: number) => ({ ...(scheme ? { Scheme: { id: scheme } } : {}), Purchase_Redemption: "Purchase", Purchase_Amount: amount, Status_PR: "Pending" });

  it("sends nothing when the rows already say the same, whatever their order or status", () => {
    expect(mergeSubform([row("1", "a", 100), row("2", "b", 200)], [our("b", 200), our("a", 100)])).toBeUndefined();
    expect(mergeSubform([], [])).toBeUndefined();
  });
  it("changes an amount on the row it belongs to", () => {
    expect(mergeSubform([row("1", "a", 100), row("2", "b", 200)], [our("a", 100), our("b", 250)])).toEqual([{ id: "1" }, { id: "2", Purchase_Amount: 250 }]);
  });
  it("adds a new line and removes one Aina no longer has, saying so for each", () => {
    expect(mergeSubform([row("1", "a", 100), row("2", "b", 200)], [our("a", 100), our("c", 50)])).toEqual([{ id: "1" }, { id: "2", _delete: null }, our("c", 50)]);
  });
  it("never removes a Zoho row with no amount", () => {
    expect(mergeSubform([row("1", "a", null)], [our("b", 500)])).toEqual([{ id: "1" }, our("b", 500)]);
    expect(mergeSubform([row("1", "a", null)], [])).toBeUndefined();
  });
  it("accepts an STP written in Zoho's purchase column", () => {
    const t = row("1", "a", 75000, { Options_C: "Flex STP- Weekly" });
    expect(mergeSubform([t], [{ Scheme: { id: "a" }, Purchase_Redemption: "Purchase", Options_C: "Normal STP - Monthly", STP_SWP_Amoount: 75000 }])).toBeUndefined();
  });
  it("a line whose scheme Zoho does not know still finds its row", () => {
    expect(mergeSubform([row("1", "a", 100)], [our(undefined, 100)])).toBeUndefined();
  });
  it("a new amount on the only row keeps the row when Zoho lists no such scheme", () => {
    const sip = (id: string, amt: number) => ({ id, Scheme_Name: null, Type_SIP: "SIP", SIP_Amount_C: amt });
    const ours = (amt: number) => ({ Type_SIP: "SIP", SIP_Amount_C: amt, Auto_Dabit_Date: 10 });
    expect(mergeSubform([sip("1", 2000)], [ours(2500)])).toEqual([{ id: "1", SIP_Amount_C: 2500 }]);
    // Two unnamed rows: which one changed is unknown, so they are replaced.
    expect(mergeSubform([sip("1", 2000), sip("2", 3000)], [ours(2500), ours(3500)])).toEqual([
      { id: "1", _delete: null }, { id: "2", _delete: null }, ours(2500), ours(3500),
    ]);
  });
});

describe("a task's Request For", () => {
  const task = (type: string | null, title: string, meta: Record<string, unknown> = {}): TaskRow => ({
    id: "t", title, type, description: null, remarks: null, priority: "normal", status: "open", department: null, assignee_id: null,
    created_by_id: null, started_at: null, due_at: null, created_at: "2026-12-10T05:00:00Z", investor_id: null, lead_id: null, meta,
  });
  const ctx: MapCtx = { user: () => undefined, contact: () => undefined, lead: () => undefined, scheme: () => undefined };
  const line = (requestKey: string, assetCategory: string, mode = "online") => ({ requestKey, schemeName: "X", assetCategory, mode });

  it("is the firm's word for the request chosen in Aina", () => {
    expect(requestFor(task("sip_registration", "SIP registration — Asha"))).toBe("SIP");
    expect(requestFor(task("purchase", "Purchase (lumpsum) — Asha", { request: { lines: [line("purchase", "Equity Schemes - Small Cap Fund")] } }))).toBe("Equity Purchase");
    expect(requestFor(task("redemption", "Redemption — Asha", { request: { lines: [line("redemption", "Debt Scheme - Liquid Fund")] } }))).toBe("Liquid Redemption");
    expect(requestFor(task("kyc_renewal", "KYC — Asha", { request: { lines: [{ requestKey: "kyc_renewal", mode: "physical" }] } }))).toBe("physical kyc");
    // Imported value first.
    expect(requestFor(task("purchase", "x", { zohoRequest: "SIF" }))).toBe("SIF");
  });
  it("is left blank when Aina does not know which it is", () => {
    expect(requestFor(task("mandate_create", "New mandate — Asha", { boChannel: "online" }))).toBeUndefined();
    expect(requestFor(task("mandate_create", "New mandate — Asha", { boChannel: "offline" }))).toBe("Physical Mandate");
    expect(requestFor(task("multi_financial", "Asha", { request: { lines: [line("switch", "x"), line("swp", "x")] } }))).toBeUndefined();
    expect(requestFor(task("general", "Call the client"))).toBeUndefined();
  });
  it("keeps the title whole unless it starts with the request and a dash", () => {
    expect(mapTask(task("sip_registration", "SIP registration — Asha"), ctx).data).toMatchObject({
      Task_Subject: "SIP registration — Asha", Request_For: "SIP", Type_of_Request: "Financial",
    });
    expect(mapTask(task("switch", "Switch — Asha"), ctx).data).toMatchObject({ Task_Subject: "Asha", Request_For: "Switch" });
    expect(mapTask(task("mandate_create", "New mandate — Asha"), ctx).data).toMatchObject({ Type_of_Request: "Non Financial" });
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("a tick against a fake Zoho", () => {
  const tenant = randomUUID();
  const user = randomUUID();
  const since = new Date(Date.now() - 3600_000).toISOString();
  const before = new Date(Date.now() - 86_400_000).toISOString();
  const SUB: Record<string, string[]> = { MF_Transaction: ["SIP_and_SIP_Stop_C", "Purchase_and_Redempti_01"], SIP_Reject: ["SIP_Rejection_Details"] };
  const zoho: Record<string, Map<string, any>> = {};
  const writes: Array<{ method: string; module: string; data: any[]; trigger: unknown }> = [];
  let seq = 9000;
  let refuse: string | null = null;
  let down = false;
  const mod = (m: string) => (zoho[m] ??= new Map());
  const put = (m: string, r: any) => (mod(m).set(String(r.id), r), r);

  const json = (status: number, body?: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status });
  const fake = async (input: any, init: any = {}) => {
    if (down) throw new Error("fetch failed");
    const url = new URL(String(input));
    if (url.pathname.endsWith("/oauth/v2/token")) return json(200, { access_token: "t", expires_in: 3600 });
    const path = url.pathname.replace(/^\/crm\/v8\//, "").split("/").map(decodeURIComponent);
    const body = init.body ? JSON.parse(init.body) : null;
    if (path[0] === "users") return json(200, { users: [{ id: "u1", full_name: "Disha Patel", email: "disha@wb.test", status: "active" }], info: {} });
    if (path[0] === "coql") {
      const q: string = body.select_query;
      const from = /from (\w+)/.exec(q)![1];
      const where = /where (.*?)(?: limit|$)/.exec(q)![1];
      let rows = [...mod(from).values()];
      for (const cond of where.split(" and ")) {
        const like = /^(\w+) like '%(\d+)'$/.exec(cond);
        const ge = /^(\w+) >= '(.*)'$/.exec(cond);
        if (ge) rows = rows.filter((r) => new Date(r[ge[1]]) >= new Date(ge[2]));
        const eq = /^(\w+) = '(.*)'$/.exec(cond);
        if (like) rows = rows.filter((r) => String(r[like[1]] ?? "").endsWith(like[2]));
        else if (eq) rows = rows.filter((r) => String(r[eq[1]]?.id ?? r[eq[1]] ?? "") === eq[2]);
      }
      return rows.length ? json(200, { data: rows, info: { more_records: false } }) : json(204);
    }
    const [m, id] = path;
    if (init.method === "GET") {
      if (id) return mod(m).has(id) ? json(200, { data: [mod(m).get(id)] }) : json(404, { code: "INVALID_DATA" });
      const fields = url.searchParams.get("fields")!.split(",");
      if (fields.length > 50) return json(400, { code: "LIMIT_EXCEEDED", message: "fields" });
      const data = url.searchParams.get("ids")!.split(",").map((x) => mod(m).get(x)).filter(Boolean)
        .map((r) => Object.fromEntries(fields.filter((f) => !SUB[m]?.includes(f)).map((f) => [f, r[f] ?? null])));
      return data.length ? json(200, { data }) : json(204);
    }
    writes.push({ method: init.method, module: m, data: body.data, trigger: body.trigger });
    return json(200, {
      data: body.data.map((d: any) => {
        if (refuse === m) return { code: "INVALID_DATA", status: "error", message: "invalid data", details: { api_name: "Mobile" } };
        const rec = init.method === "POST" ? put(m, { id: String(++seq) }) : mod(m).get(String(d.id));
        if (!rec) return { code: "INVALID_DATA", status: "error", message: "the id given seems to be invalid" };
        for (const [k, v] of Object.entries(d)) {
          if (k === "id") continue;
          if (!SUB[m]?.includes(k)) rec[k] = v;
          else {
            let rows: any[] = (v as any[]).length ? [...(rec[k] ?? [])] : [];
            for (const x of v as any[]) {
              if (!x.id) rows.push({ ...x, id: String(++seq) });
              else if ("_delete" in x) rows = rows.filter((y) => y.id !== x.id);
              else rows = rows.map((y) => (y.id === x.id ? { ...y, ...x } : y));
            }
            rec[k] = rows;
          }
        }
        if (d.First_Name || d.Last_Name) rec.Full_Name = [rec.First_Name, rec.Last_Name].filter(Boolean).join(" ");
        return { code: "SUCCESS", status: "success", details: { id: rec.id } };
      }),
    });
  };

  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  let engine: typeof import("@/lib/integrations/zoho/writeback/engine");
  let config: typeof import("@/lib/integrations/zoho/writeback/config");
  const q = async (t: ReturnType<typeof import("drizzle-orm").sql>) => (await withSystem((tx) => tx.execute(t))).rows as Array<Record<string, any>>;
  const conn = { tenantId: tenant, clientId: "c", clientSecret: "s", dataCenter: "in", refreshToken: "r", grantedBy: null } as any;
  const tick = async () => {
    writes.length = 0;
    return engine.runWriteback(tenant, conn, withSystem);
  };
  const audit = (type: string, id: string, action: string) =>
    q(sql`INSERT INTO audit_log (tenant_id, actor_user_id, action, entity_type, entity_id) VALUES (${tenant}::uuid, ${user}::uuid, ${action}, ${type}, ${id}::uuid)`);
  const link = async (module: string, id: string) => (await q(sql`SELECT * FROM zoho_sync_links WHERE tenant_id = ${tenant}::uuid AND entity_type = ${"wb_" + module} AND entity_id = ${id}`))[0];
  const bump = (table: string, id: string) => q(sql`UPDATE ${sql.raw(table)} SET updated_at = clock_timestamp() WHERE id = ${id}::uuid`);

  const oldClient = randomUUID();
  const newClient = randomUUID();
  const rtaClient = randomUUID();
  const imported = randomUUID();
  const oldMeeting = randomUUID();

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    process.env.ZOHO_WRITEBACK_LAG_SECONDS = "0";
    vi.stubGlobal("fetch", fake);
    ({ withSystem } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    engine = await import("@/lib/integrations/zoho/writeback/engine");
    config = await import("@/lib/integrations/zoho/writeback/config");
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'WB Wealth', 'WB Wealth', ${"ARN-WB-" + tenant.slice(0, 6)})`);
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${user}::uuid, ${tenant}::uuid, 'disha@wb.test', 'Disha Patel', ARRAY['owner']::text[], 'active')`);
    await q(sql`INSERT INTO investors (id, tenant_id, name, phone, pan, address, custom_fields, created_at, updated_at) VALUES
      (${oldClient}::uuid, ${tenant}::uuid, 'Old Client', '9825000001', 'ABCDE1234F', '{"line1":"Family head address"}'::jsonb, '{"cf_zoho_record_id":"501"}'::jsonb, ${before}::timestamptz, ${before}::timestamptz),
      (${rtaClient}::uuid, ${tenant}::uuid, 'Registrar Client', '9825000003', 'ABCDE1234H', NULL, '{}'::jsonb, ${before}::timestamptz, ${before}::timestamptz)`);
    await q(sql`INSERT INTO business_entries (id, tenant_id, investor_id, client_name, business_date, product_type, status, notes, rm_id, created_at, updated_at)
      VALUES (${imported}::uuid, ${tenant}::uuid, ${oldClient}::uuid, 'Old Client', '2026-12-01', 'mutual_fund', 'confirmed', 'Zoho MFT100', ${user}::uuid, ${before}::timestamptz, ${before}::timestamptz)`);
    await q(sql`INSERT INTO business_entry_lines (tenant_id, entry_id, scheme_name, txn_type, amount, asset_class, sort_order)
      VALUES (${tenant}::uuid, ${imported}::uuid, 'Alpha Equity Fund', 'lumpsum', 1000, 'equity', 0)`);
    put("Contacts", { id: "501", Full_Name: "Old Client", First_Name: "Old", Last_Name: "Client", Mobile: "+91 9825000001", Pan_Card_No: "ABCDE1234F", Mailing_Street: "Their own address", Description: "Zoho's own note" });
    put("Scheme_List", { id: "71", Name: "Alpha Equity Fund - Regular Growth" });
    put("Scheme_List", { id: "72", Name: "Beta Liquid Fund" });
    put("MF_Transaction", {
      id: "601", Name: "MFT100", Date_MF: "2026-12-01", Client_Name_MF: { id: "501" }, Owner: { id: "u1" }, Remarks: "keep me",
      Purchase_and_Redempti_01: [
        { id: "611", Scheme: { id: "71" }, Purchase_Redemption: "Purchase", Type_C: "Equity", Purchase_Amount: 1000 },
        { id: "612", Scheme: { id: "72" }, Purchase_Redemption: "Redemption", Type_C: "Liquid", Redemption_Amount: null },
      ],
    });
    await q(sql`INSERT INTO review_meetings (id, tenant_id, investor_id, meeting_type, meeting_date, meeting_mode, created_at, updated_at)
      VALUES (${oldMeeting}::uuid, ${tenant}::uuid, ${oldClient}::uuid, 'review', '2099-01-10T05:00:00Z', 'office', ${before}::timestamptz, ${before}::timestamptz)`);
    put("Events", { id: "701", Event_Title: "Zoho title", Start_DateTime: "2099-01-10T10:30:00+05:30", Who_Id: { id: "501" }, Meeting_Venue__s: "Client location" });
    await withSystem((tx) => config.switchOn(tx, tenant, user, since));
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (!withSystem) return;
    await withSystem(async (tx) => {
      await tx.execute(sql`UPDATE tenants SET deleted_at = now() WHERE id = ${tenant}::uuid`);
      await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenant}, true)`);
      await tx.execute(sql`SELECT platform_purge_tenant(${tenant}::uuid)`);
    }).catch((e) => console.error("cleanup", e));
  });

  it("sends nothing for records nobody has touched", async () => {
    expect(await tick()).toMatchObject({ sent: 0, failed: 0 });
    expect(writes).toHaveLength(0);
  });

  it("a registrar update of a client is not sent; a person's edit sends only what changed", async () => {
    await q(sql`UPDATE investors SET email = 'old@client.test', updated_at = clock_timestamp() WHERE id = ${oldClient}::uuid`);
    await tick();
    expect(writes).toHaveLength(0);
    await audit("investor", oldClient, "investor.update");
    await bump("investors", oldClient);
    expect(await tick()).toMatchObject({ sent: 1, failed: 0 });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ method: "PUT", module: "Contacts", trigger: [] });
    expect(Object.keys(writes[0].data[0]).sort()).toEqual(["Email", "id"]);
    expect(mod("Contacts").get("501")).toMatchObject({ Email: "old@client.test", Mailing_Street: "Their own address", Description: "Zoho's own note" });
    // The same state again: nothing to write.
    await bump("investors", oldClient);
    await tick();
    expect(writes).toHaveLength(0);
  });

  it("a new client is created once and its Zoho id kept on the record", async () => {
    await q(sql`INSERT INTO investors (id, tenant_id, name, phone, pan, rm_id) VALUES (${newClient}::uuid, ${tenant}::uuid, 'New Person Shah', '9825000002', 'ABCDE1234G', ${user}::uuid)`);
    await audit("investor", newClient, "investor.create");
    await tick();
    const made = [...mod("Contacts").values()].filter((c) => c.Last_Name === "Shah");
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ First_Name: "New Person", Owner: { id: "u1" }, Pan_Card_No: "ABCDE1234G" });
    expect((await q(sql`SELECT custom_fields->>'cf_zoho_record_id' AS z FROM investors WHERE id = ${newClient}::uuid`))[0].z).toBe(made[0].id);
    await bump("investors", newClient);
    await tick();
    expect([...mod("Contacts").values()].filter((c) => c.Last_Name === "Shah")).toHaveLength(1);
  });

  it("a client already entered in Zoho is linked, not doubled", async () => {
    const id = randomUUID();
    put("Contacts", { id: "502", Full_Name: "Twin Mehta", First_Name: "Twin", Last_Name: "Mehta", Mobile: "9825000009" });
    put("Contacts", { id: "503", Full_Name: "Other Mehta", First_Name: "Other", Last_Name: "Mehta", Mobile: "9825000009" });
    await q(sql`INSERT INTO investors (id, tenant_id, name, phone) VALUES (${id}::uuid, ${tenant}::uuid, 'Twin Mehta', '9825000009')`);
    await audit("investor", id, "investor.create");
    await tick();
    expect((await link("contacts", id)).zoho_id).toBe("502");
    expect(writes.filter((w) => w.method === "POST")).toHaveLength(0);
  });

  it("an entry for a client Zoho lacks creates the client first, then the entry", async () => {
    const e = randomUUID();
    await q(sql`INSERT INTO business_entries (id, tenant_id, investor_id, client_name, business_date, product_type, status, rm_id)
      VALUES (${e}::uuid, ${tenant}::uuid, ${rtaClient}::uuid, 'Registrar Client', '2026-12-10', 'mutual_fund', 'confirmed', ${user}::uuid)`);
    await q(sql`INSERT INTO business_entry_lines (tenant_id, entry_id, scheme_name, txn_type, amount, asset_class, sip_date, sort_order) VALUES
      (${tenant}::uuid, ${e}::uuid, 'Alpha Equity Fund', 'sip', 5000, 'equity', '10', 0),
      (${tenant}::uuid, ${e}::uuid, 'Beta Liquid Fund', 'redemption', 20000, 'liquid', NULL, 1)`);
    expect(await tick()).toMatchObject({ sent: 2, failed: 0 });
    expect(writes.map((w) => w.module)).toEqual(["Contacts", "MF_Transaction"]);
    const mft = mod("MF_Transaction").get((await link("business", e)).zoho_id);
    expect(mft.Client_Name_MF.id).toBe((await link("contacts", rtaClient)).zoho_id);
    expect(mft.SIP_and_SIP_Stop_C).toMatchObject([{ Scheme_Name: { id: "71" }, Type_SIP: "SIP", SIP_Amount_C: 5000, Auto_Dabit_Date: 10 }]);
    expect(mft.Purchase_and_Redempti_01).toMatchObject([{ Scheme: { id: "72" }, Purchase_Redemption: "Redemption", Redemption_Amount: 20000 }]);
  });

  it("an edited imported entry updates its own MF Transaction, keeping what Aina does not hold", async () => {
    await q(sql`UPDATE business_entries SET notes = 'rewritten', updated_at = clock_timestamp() WHERE id = ${imported}::uuid`);
    await q(sql`UPDATE business_entry_lines SET amount = 1500 WHERE entry_id = ${imported}::uuid`);
    await audit("business_entry", imported, "business_entry.update");
    await tick();
    const t = mod("MF_Transaction").get("601");
    expect(t.Purchase_and_Redempti_01).toHaveLength(2);
    expect(t.Purchase_and_Redempti_01[0]).toMatchObject({ id: "611", Purchase_Amount: 1500 });
    expect(t.Purchase_and_Redempti_01[1].id).toBe("612");
    expect(t.Remarks).toBe("keep me");
    expect(mod("MF_Transaction").size).toBe(2);
  });

  it("a cancelled entry is reported, never deleted in Zoho", async () => {
    await q(sql`UPDATE business_entries SET status = 'cancelled', updated_at = clock_timestamp() WHERE id = ${imported}::uuid`);
    await audit("business_entry", imported, "business_entry.cancel");
    await tick();
    expect(writes).toHaveLength(0);
    expect(await link("business", imported)).toMatchObject({ status: "skipped", last_error: "Cancelled in Aina — remove MFT100 in Zoho by hand" });
    expect(mod("MF_Transaction").has("601")).toBe(true);
  });

  it("two rejections of a client on one day are one SIP Reject; a later one joins it; a recovery changes its row", async () => {
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    const add = (id: string, scheme: string, amt: number) =>
      q(sql`INSERT INTO sip_rejections (id, tenant_id, investor_id, rejection_date, rejection_amount, scheme_name) VALUES (${id}::uuid, ${tenant}::uuid, ${oldClient}::uuid, '2026-12-10', ${amt}, ${scheme})`);
    await add(a, "Alpha Equity Fund", 5000);
    await add(b, "Beta Liquid Fund", 3000);
    await tick();
    expect(mod("SIP_Reject").size).toBe(1);
    await add(c, "Alpha Equity Fund", 700);
    await tick();
    expect(mod("SIP_Reject").size).toBe(1);
    const parent = [...mod("SIP_Reject").values()][0];
    expect(parent.SIP_Rejection_Details.map((d: any) => d.Amount)).toEqual([5000, 3000, 700]);
    await q(sql`UPDATE sip_rejections SET recovery_status = 'recovered', updated_at = clock_timestamp() WHERE id = ${b}::uuid`);
    await tick();
    expect(parent.SIP_Rejection_Details.map((d: any) => d.Status)).toEqual([undefined, "Purchase done", undefined]);
  });

  it("meetings, tasks and calls reach Zoho; an automatic reminder does not", async () => {
    const [meeting, task, reminder, callId, lead] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await q(sql`INSERT INTO leads (id, tenant_id, name, phone, owner_id) VALUES (${lead}::uuid, ${tenant}::uuid, 'Ulka Pawar', '9825000020', ${user}::uuid)`);
    await q(sql`INSERT INTO review_meetings (id, tenant_id, lead_id, meeting_type, meeting_date, meeting_mode, duration_minutes, rm_id) VALUES (${meeting}::uuid, ${tenant}::uuid, ${lead}::uuid, 'review', '2026-12-12T05:00:00Z', 'office', 30, ${user}::uuid)`);
    await q(sql`INSERT INTO tasks (id, tenant_id, subject_type, subject_id, type, title, created_by_id, assignee_id) VALUES
      (${task}::uuid, ${tenant}::uuid, 'investor', ${oldClient}::uuid, 'general', 'Bank change form', ${user}::uuid, ${user}::uuid),
      (${reminder}::uuid, ${tenant}::uuid, 'investor', ${oldClient}::uuid, 'general', 'Automatic reminder', NULL, NULL)`);
    await audit("task", task, "task.create");
    await q(sql`INSERT INTO activities (id, tenant_id, kind, subject_type, subject_id, direction, occurred_at, owner_user_id) VALUES (${callId}::uuid, ${tenant}::uuid, 'call', 'investor', ${oldClient}::uuid, 'outbound', now(), ${user}::uuid)`);
    expect(await tick()).toMatchObject({ failed: 0, waiting: 0 });
    const leadZ = (await link("leads", lead)).zoho_id;
    expect(mod("Events").get((await link("meetings", meeting)).zoho_id)).toMatchObject({
      Start_DateTime: "2026-12-12T10:30:00+05:30", End_DateTime: "2026-12-12T11:00:00+05:30", What_Id: { id: leadZ }, $se_module: "Leads", Meeting_Venue__s: "In-office",
    });
    expect([...mod("Query_Tracker").values()]).toMatchObject([{ Task_Subject: "Bank change form", Client_Name: { id: "501" }, Assign_To: { id: "u1" } }]);
    expect(mod("Calls").get((await link("calls", callId)).zoho_id)).toMatchObject({ Who_Id: { id: "501" }, Call_Type: "Outbound", Call_Duration: "00:01" });
  });

  it("an imported meeting that is rescheduled moves its own Zoho event", async () => {
    await q(sql`UPDATE review_meetings SET meeting_date = '2099-01-11T06:00:00Z', updated_at = clock_timestamp() WHERE id = ${oldMeeting}::uuid`);
    const n = mod("Events").size;
    await tick();
    expect(mod("Events").size).toBe(n);
    expect(mod("Events").get("701")).toMatchObject({ Start_DateTime: "2099-01-11T11:30:00+05:30", Event_Title: "Zoho title", Meeting_Venue__s: "Client location" });
  });

  it("a field set differently in Aina before the switch-on goes only once it is changed here", async () => {
    await q(sql`UPDATE investors SET address = '{"line1":"12 New Street"}'::jsonb, updated_at = clock_timestamp() WHERE id = ${oldClient}::uuid`);
    await audit("investor", oldClient, "investor.update");
    await tick();
    expect(mod("Contacts").get("501").Mailing_Street).toContain("12 New Street");
    // Zoho changed later on its own: an edit of something else leaves it.
    mod("Contacts").get("501").Mailing_Street = "Corrected in Zoho";
    await q(sql`UPDATE investors SET email = 'newer@client.test', updated_at = clock_timestamp() WHERE id = ${oldClient}::uuid`);
    await tick();
    expect(mod("Contacts").get("501")).toMatchObject({ Email: "newer@client.test", Mailing_Street: "Corrected in Zoho" });
  });

  it("a registrar's rejection stays in Aina, and a call Zoho already has is linked, not doubled", async () => {
    const [rej, callId] = [randomUUID(), randomUUID()];
    const n = mod("SIP_Reject").size;
    await q(sql`INSERT INTO sip_rejections (id, tenant_id, investor_id, rejection_date, rejection_amount, scheme_name, dedup_key) VALUES (${rej}::uuid, ${tenant}::uuid, ${oldClient}::uuid, '2026-12-09', 900, 'Alpha Equity Fund', ${"tx:" + rej})`);
    put("Calls", { id: "801", Subject: "Outgoing call to Old Client", Call_Type: "Outbound", Call_Start_Time: "2026-12-09T10:30:00+05:30", Who_Id: { id: "501" } });
    const calls = mod("Calls").size;
    await q(sql`INSERT INTO activities (id, tenant_id, kind, subject_type, subject_id, direction, occurred_at, owner_user_id) VALUES (${callId}::uuid, ${tenant}::uuid, 'call', 'investor', ${oldClient}::uuid, 'outbound', '2026-12-09T05:00:00Z', ${user}::uuid)`);
    await tick();
    expect(mod("SIP_Reject").size).toBe(n);
    expect(await link("sip_rejections", rej)).toBeUndefined();
    expect(mod("Calls").size).toBe(calls);
    expect((await link("calls", callId)).zoho_id).toBe("801");
  });

  it("when Zoho does not answer, nothing is marked failed and everything goes later", async () => {
    const id = randomUUID();
    await q(sql`INSERT INTO leads (id, tenant_id, name, phone) VALUES (${id}::uuid, ${tenant}::uuid, 'Outage Person', '9825000050')`);
    vi.setSystemTime(Date.now() + 2 * 3600_000); // the cached user list and token have expired
    down = true;
    expect(await tick()).toMatchObject({ sent: 0, failed: 0 });
    expect(await link("leads", id)).toBeUndefined();
    const cfg = await withSystem((tx) => config.loadConfig(tx, tenant));
    expect(cfg.lastRun?.error).toMatch(/fetch failed/);
    down = false;
    await tick();
    expect((await link("leads", id)).status).toBe("synced");
    vi.useRealTimers();
  });

  it("a refusal is kept with Zoho's reason and tried again later, without a second copy", async () => {
    const id = randomUUID();
    await q(sql`INSERT INTO leads (id, tenant_id, name, phone) VALUES (${id}::uuid, ${tenant}::uuid, 'Refused Lead', '9825000030')`);
    refuse = "Leads";
    expect(await tick()).toMatchObject({ failed: 1 });
    expect(await link("leads", id)).toMatchObject({ status: "error", attempts: 1, last_error: "INVALID_DATA: invalid data (Mobile)" });
    refuse = null;
    await tick(); // too soon
    expect((await link("leads", id)).status).toBe("error");
    await q(sql`UPDATE zoho_sync_links SET updated_at = now() - interval '11 minutes' WHERE tenant_id = ${tenant}::uuid AND entity_id = ${id}`);
    await tick();
    expect(await link("leads", id)).toMatchObject({ status: "synced", attempts: 0, last_error: null });
    expect([...mod("Leads").values()].filter((l) => l.Last_Name === "Lead")).toHaveLength(1);
  });

  it("the preview writes nothing, to Zoho or to the links", async () => {
    const id = randomUUID();
    await q(sql`INSERT INTO leads (id, tenant_id, name, phone) VALUES (${id}::uuid, ${tenant}::uuid, 'Preview Only', '9825000040')`);
    writes.length = 0;
    const cfg = await withSystem((tx) => config.loadConfig(tx, tenant));
    const rows = await engine.previewWriteback(tenant, conn, withSystem, cfg);
    expect(rows.find((r) => r.entityId === id)).toMatchObject({ module: "leads", action: "create" });
    expect(writes).toHaveLength(0);
    expect(await link("leads", id)).toBeUndefined();
    const sent = await engine.sendOne(tenant, conn, withSystem, cfg, "leads", id);
    expect(sent[0]).toMatchObject({ action: "create" });
    expect((await link("leads", id)).status).toBe("synced");
  });

  it("switched off, a tick does nothing", async () => {
    await withSystem((tx) => config.mergeConfig(tx, tenant, { enabled: false }));
    expect(await tick()).toBeNull();
  });
});
