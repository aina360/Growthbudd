/** Several leads or clients at once: the insurance desk without "edit all", and what each request leaves alone. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { INSURANCE_DESK_PERMISSIONS } from "@/lib/auth/insurance-desk";
import { LEAD_PRODUCT_GROUPS } from "@/lib/insurance/leads/core";

const TEST_DB = process.env.TEST_DATABASE_URL;
let session: any = null;
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => session, getSession: async () => session }));
const product = (line: string) => LEAD_PRODUCT_GROUPS.find((g) => g.line === line)!.products[0];

describe.skipIf(!TEST_DB)("several at once — database", () => {
  const [on, off, pkg] = Array.from({ length: 3 }, () => randomUUID());
  const people = (t: string) => who[t];
  const who: Record<string, Record<"owner" | "desk" | "mate" | "rm" | "gone", string>> = {};
  for (const t of [on, off]) who[t] = { owner: randomUUID(), desk: randomUUID(), mate: randomUUID(), rm: randomUUID(), gone: randomUUID() };
  let db: typeof import("@/db/client");
  const q = async (t: any) => (await db.withSystem((tx) => tx.execute(t))).rows as any[];
  const as = (t: string, k: "owner" | "desk" | "rm", extra: object = {}) => {
    const roles = { owner: ["owner"], desk: ["insurance_team"], rm: ["rm"] }[k];
    session = { tenantId: t, userId: who[t][k], branchId: null, roles, permissions: k === "desk" ? [...INSURANCE_DESK_PERMISSIONS] : null, email: "", name: "U", ...extra };
  };
  const post = async (what: "leads" | "investors", body: unknown) => {
    const { NextRequest } = await import("next/server");
    const { POST } = what === "leads" ? await import("@/app/api/leads/bulk/route") : await import("@/app/api/investors/bulk/route");
    const res = await POST(new NextRequest("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    return { status: res.status, json: await res.json() };
  };
  const lead = async (t: string, over: { owner?: string; product?: string | null; stage?: string; client?: string } = {}) => {
    const id = randomUUID(), p = over.product === undefined ? product("personal") : over.product;
    await q(sql`INSERT INTO leads (id, tenant_id, name, insurance_product, pipeline, owner_id, stage, converted_investor_id)
      VALUES (${id}::uuid, ${t}::uuid, 'Asha Test', ${p}, ${p ? "insurance" : "mf"}, ${over.owner ?? who[t].mate}::uuid, ${over.stage ?? "new"}, ${over.client ?? null}::uuid)`);
    return id;
  };
  const client = async (t: string, rm: string | null, family: string | null = null) => {
    const id = randomUUID();
    await q(sql`INSERT INTO investors (id, tenant_id, name, rm_id, family_id) VALUES (${id}::uuid, ${t}::uuid, 'Asha Test', ${rm}::uuid, ${family}::uuid)`);
    return id;
  };
  const leadNow = async (id: string) => (await q(sql`SELECT stage, lost_reason, owner_id FROM leads WHERE id = ${id}::uuid`))[0];
  const rmOf = async (id: string) => (await q(sql`SELECT rm_id FROM investors WHERE id = ${id}::uuid`))[0].rm_id;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!; process.env.APP_DATABASE_URL = ""; process.env.ALLOW_SYSTEM_TX = "1";
    db = await import("@/db/client");
    await q(sql`INSERT INTO packages (id, key, name) VALUES (${pkg}::uuid, ${"ib-" + pkg.slice(0, 6)}, 'Ib')`);
    for (const t of [on, off]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Ib', 'Ib', ${"ARN-IB-" + t.slice(0, 6)})`);
      await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status, feature_flags_override)
        VALUES (${t}::uuid, ${pkg}::uuid, 'ib', 'active', ${JSON.stringify(t === on ? { insuranceLeads: true, insuranceDesk: true, insuranceTeamLines: true } : {})}::jsonb)`);
      const p = people(t);
      for (const [id, role, status, line] of [[p.owner, "owner", "active", null], [p.desk, "insurance_team", "active", null], [p.mate, "insurance_team", "active", "personal"], [p.rm, "rm", "active", null], [p.gone, "insurance_team", "suspended", null]]) {
        await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status, insurance_line) VALUES (${id}::uuid, ${t}::uuid, ${"ib-" + id!.slice(0, 8) + "@t.in"}, 'U', ARRAY[${role}]::text[], ${status}, ${line})`);
      }
    }
  }, 90_000);

  afterAll(async () => {
    if (!db) return;
    for (const t of [on, off]) {
      for (const table of ["notifications", "events_outbox", "audit_log", "lead_stage_history", "lead_blueprint_instances", "leads", "investors", "families", "users", "subscriptions"]) await q(sql`DELETE FROM ${sql.raw(table)} WHERE tenant_id = ${t}::uuid`).catch(() => {});
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM packages WHERE id = ${pkg}::uuid`).catch(() => {});
  }, 60_000);

  it("changes the status of insurance leads and leaves the rest", async () => {
    as(on, "desk");
    const [a, b, same, mf, won] = [await lead(on), await lead(on, { owner: who[on].desk }), await lead(on, { stage: "contact_in_future" }), await lead(on, { product: null, owner: who[on].rm }), await lead(on, { stage: "won_lead", client: await client(on, who[on].desk) })];
    const r = await post("leads", { ids: [a, b, same, mf, won], action: "insurance_status", value: "follow_up" });
    expect(r, JSON.stringify(r.json)).toMatchObject({ status: 200, json: { updated: 2, skipped: 3 } });
    for (const id of [a, b]) expect(await leadNow(id)).toMatchObject({ stage: "contact_in_future" });
    expect([(await leadNow(mf)).stage, (await leadNow(won)).stage]).toEqual(["new", "won_lead"]);
    expect((await q(sql`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${on}::uuid AND action = 'lead.stage_change'`))[0].n).toBe(2);
  }, 60_000);

  it("asks why leads were lost, and never marks one Converted", async () => {
    as(on, "desk");
    const id = await lead(on);
    expect(await post("leads", { ids: [id], action: "insurance_status", value: "lost" })).toMatchObject({ status: 400, json: { error: "Choose why the lead was lost." } });
    expect((await post("leads", { ids: [id], action: "insurance_status", value: "converted" })).status).toBe(400);
    expect(await leadNow(id)).toMatchObject({ stage: "new" });
    expect((await post("leads", { ids: [id], action: "insurance_status", value: "lost", reason: "Premium too high" })).json.updated).toBe(1);
    expect(await leadNow(id)).toMatchObject({ stage: "not_qualified", lost_reason: "Premium too high" });
    await post("leads", { ids: [id], action: "insurance_status", value: "junk" });
    expect(await leadNow(id)).toMatchObject({ lost_reason: "Duplicate or junk" });
  }, 60_000);

  it("gives insurance leads to another owner, but not another line's, and not someone who left", async () => {
    as(on, "desk");
    const [mine, big, mf] = [await lead(on, { owner: who[on].desk }), await lead(on, { owner: who[on].desk, product: product("commercial") }), await lead(on, { product: null, owner: who[on].rm })];
    const ids = [mine, big, mf];
    expect((await post("leads", { ids, action: "assign", value: who[on].mate })).json).toMatchObject({ updated: 1, skipped: 2 });
    expect([(await leadNow(mine)).owner_id, (await leadNow(big)).owner_id, (await leadNow(mf)).owner_id]).toEqual([who[on].mate, who[on].desk, who[on].rm]);
    expect((await q(sql`SELECT before FROM audit_log WHERE tenant_id = ${on}::uuid AND action = 'lead.bulk_assign' ORDER BY at DESC LIMIT 1`))[0].before).toEqual({ owners: { [mine]: who[on].desk } });
    expect((await post("leads", { ids: [mine], action: "assign", value: who[on].gone })).status).toBe(400);
    // The owner of the firm moves any lead, the investment ones too.
    as(on, "owner");
    expect((await post("leads", { ids: [mine, mf], action: "assign", value: who[on].desk })).json).toMatchObject({ updated: 2, skipped: 0 });
    // Someone on one line never touches the other's.
    as(on, "desk", { insuranceLine: "personal" });
    expect((await post("leads", { ids: [mine, big], action: "insurance_status", value: "contacted" })).json).toMatchObject({ updated: 1, skipped: 1 });
    expect(await leadNow(big)).toMatchObject({ stage: "new" });
  }, 60_000);

  it("keeps the investment steps, and everyone else, where they were", async () => {
    as(on, "desk");
    const id = await lead(on, { owner: who[on].desk });
    for (const body of [{ action: "stage", value: "call_done" }, { action: "follow_up", value: "2027-02-01" }]) expect((await post("leads", { ids: [id], ...body })).status).toBe(403);
    as(on, "rm");
    expect((await post("leads", { ids: [id], action: "assign", value: who[on].rm })).status).toBe(403);
    as(off, "desk");
    const o = await lead(off, { owner: who[off].desk, product: null });
    expect((await post("leads", { ids: [o], action: "assign", value: who[off].mate })).status).toBe(403);
    expect((await post("investors", { ids: [await client(off, who[off].desk)], action: "assign", value: who[off].mate })).status).toBe(403);
    as(off, "owner");
    expect((await post("leads", { ids: [o], action: "insurance_status", value: "contacted" })).status).toBe(400);
    expect((await post("leads", { ids: [o], action: "assign", value: who[off].mate })).json).toMatchObject({ updated: 1, skipped: 0 });
  }, 60_000);

  it("gives the desk's clients another RM, and leaves an investment RM's clients and families", async () => {
    as(on, "desk");
    const family = async () => { const id = randomUUID(); await q(sql`INSERT INTO families (id, tenant_id, head_name, family_name) VALUES (${id}::uuid, ${on}::uuid, 'Asha Test', 'Test Family')`); return id; };
    const [ours, mixed] = [await family(), await family()];
    const [a, kin, theirs, half] = [await client(on, who[on].desk, ours), await client(on, who[on].desk, ours), await client(on, who[on].rm), await client(on, who[on].mate, mixed)];
    const other = await client(on, who[on].rm, mixed);
    const r = await post("investors", { ids: [a, theirs, half], action: "assign", value: who[on].mate });
    expect(r, JSON.stringify(r.json)).toMatchObject({ status: 200, json: { updated: 1, skipped: 2 } });
    expect([await rmOf(a), await rmOf(kin), await rmOf(theirs), await rmOf(half), await rmOf(other)]).toEqual([who[on].mate, who[on].mate, who[on].rm, who[on].mate, who[on].rm]);
    for (const body of [{ action: "tier", value: "A" }, { action: "delete" }, { action: "assign", value: null }, { action: "field", field: "city", value: "X" }]) expect((await post("investors", { ids: [a], ...body })).status).toBe(403);
    expect((await post("investors", { ids: [a], action: "assign", value: who[on].gone })).status).toBe(400);
  }, 60_000);

  it("holds someone who sees only their own work to their own leads and clients", async () => {
    as(on, "desk", { insuranceOwnBook: true });
    const [mine, team] = [await lead(on, { owner: who[on].desk }), await lead(on)];
    expect((await post("leads", { ids: [mine, team], action: "insurance_status", value: "contacted" })).json).toMatchObject({ updated: 1, skipped: 1 });
    expect((await post("leads", { ids: [mine, team], action: "delete" })).json).toMatchObject({ updated: 1, skipped: 1 });
    expect([(await leadNow(mine)).lost_reason, (await leadNow(team)).lost_reason]).toEqual(["__deleted__", null]);
    const fam = randomUUID();
    await q(sql`INSERT INTO families (id, tenant_id, head_name, family_name) VALUES (${fam}::uuid, ${on}::uuid, 'Asha Test', 'Test Family')`);
    const [own, mates, shared] = [await client(on, who[on].desk), await client(on, who[on].mate), await client(on, who[on].desk, fam)];
    await client(on, who[on].mate, fam);
    expect((await post("investors", { ids: [own, mates, shared], action: "assign", value: who[on].mate })).json).toMatchObject({ updated: 1, skipped: 2 });
    expect([await rmOf(own), await rmOf(shared)]).toEqual([who[on].mate, who[on].desk]);
  }, 60_000);
});
