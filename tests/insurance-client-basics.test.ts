/** An insurance firm's client: added with only a name, warned about when already known, and their insurance on the client page. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { renewalNote } from "@/lib/insurance/client-figures";
import { addDays, istToday } from "@/lib/insurance/rfq/renewal-core";
import { relatedItems, type RelatedCounts } from "@/lib/investors/related-counts";
import { contactToCheck, sameContactMessage } from "@/lib/investors/same-contact";

const TEST_DB = process.env.TEST_DATABASE_URL;
let session: any = null;
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => session, getSession: async () => session }));

describe("already in the CRM", () => {
  it("asks only about a complete mobile, email or PAN", () => {
    expect(contactToCheck({ phone: "98765", email: "asha", pan: " " })).toBeNull();
    expect(contactToCheck({ phone: "+91 90000 00001", email: " a@example.com " })).toEqual({ phone: "+91 90000 00001", email: "a@example.com" });
  });
  it("names the client or open lead, and nobody else's client", () => {
    expect(sameContactMessage({ clients: [{ name: "Asha", matchedOn: ["phone", "email"] }, { outsideBook: true, matchedOn: ["phone"] }], matches: [{ name: "Ravi", stage: "contacted", matchedOn: ["email"] }] }))
      .toBe("Already in the CRM: client Asha (same mobile and email), another team member's client (same mobile), open lead Ravi (same email).");
  });
  it("lets a finished lead pass", () => {
    expect(sameContactMessage({ matches: ["converted", "lost"].map((stage) => ({ name: "Ravi", stage, matchedOn: ["phone"] })), clients: [] })).toBeNull();
    expect(sameContactMessage({})).toBeNull();
  });
});

describe("the client's insurance figures", () => {
  it("says when the next renewal is, and what is late", () => {
    const next = (days: number) => ({ on: "2027-01-10", days, what: "Health" });
    expect(renewalNote({ next: next(0), overdue: 0 })).toBe("today · Health");
    expect(renewalNote({ next: next(12), overdue: 1 })).toBe("in 12 days · Health · 1 overdue");
    expect(renewalNote({ next: null, overdue: 0 })).toBe("Nothing due");
    expect(renewalNote({ next: null, overdue: 2 })).toBe("2 overdue");
  });
  it("lists RFQs and quotations only where they are counted", () => {
    const id = randomUUID(), extra = { nominees: 0, referrals: 0, nominates: true }, none = {} as RelatedCounts;
    expect(relatedItems(id, none, extra).some((i) => ["rfqs", "quotations"].includes(i.key))).toBe(false);
    const both = relatedItems(id, { ...none, rfqs: 2, quotations: 0 }, { ...extra, canQuote: true }).filter((i) => ["rfqs", "quotations"].includes(i.key));
    expect(both.map((i) => [i.key, i.count, i.newHref?.includes(id)])).toEqual([["rfqs", 2, true], ["quotations", 0, true]]);
    expect(relatedItems(id, { ...none, rfqs: 1 }, extra).find((i) => i.key === "rfqs")?.newHref).toBeUndefined();
  });
});

describe.skipIf(!TEST_DB)("an insurance client — database", () => {
  const [on, off, pkg] = Array.from({ length: 3 }, () => randomUUID());
  const owner: Record<string, string> = { [on]: randomUUID(), [off]: randomUUID() };
  let withSystem: typeof import("@/db/client").withSystem, withTenant: typeof import("@/db/client").withTenant, sql: typeof import("drizzle-orm").sql;
  const q = (t: any) => withSystem((tx) => tx.execute(t));
  const as = (t: string, roles = ["owner"], permissions: string[] | null = null) => { session = { tenantId: t, userId: owner[t], branchId: null, roles, permissions, email: "", name: "U" }; };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO packages (id, key, name) VALUES (${pkg}::uuid, ${"cb-" + pkg.slice(0, 6)}, 'Cb')`);
    for (const t of [on, off]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Cb', 'Cb', ${"ARN-CB-" + t.slice(0, 6)})`);
      await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status, feature_flags_override)
                  VALUES (${t}::uuid, ${pkg}::uuid, 'cb', 'active', ${JSON.stringify(t === on ? { insuranceRfq: true, insuranceLeads: true } : {})}::jsonb)`);
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${owner[t]}::uuid, ${t}::uuid, ${"cb-" + owner[t].slice(0, 8) + "@t.in"}, 'U', ARRAY['owner']::text[], 'active')`);
    }
  }, 90_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [on, off]) {
      for (const table of ["insurance_claims", "insurance_policies", "insurance_rfq_quotes", "insurance_rfqs", "notifications", "events_outbox", "activities", "tasks", "blueprint_stage_history", "blueprint_instances", "client_opportunities", "audit_log", "investors", "subscriptions", "users"]) {
        await q(sql`DELETE FROM ${sql.raw(table)} WHERE tenant_id = ${t}::uuid`).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM packages WHERE id = ${pkg}::uuid`).catch(() => {});
  }, 60_000);

  const post = async (mod: Promise<any>, body: unknown) => {
    const { NextRequest } = await import("next/server");
    const res = await (await mod).POST(new NextRequest("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    return { status: res.status as number, body: await res.json() };
  };
  const add = (body: object) => post(import("@/app/api/investors/route"), body);
  const related = async (id: string, query: string) => {
    const { NextRequest } = await import("next/server");
    const res = await (await import("@/app/api/investors/[id]/related/route")).GET(new NextRequest(`http://localhost/x?${query}`), { params: Promise.resolve({ id }) });
    return { status: res.status, body: await res.json() };
  };
  let id = "";

  it("is added with only a name, twice if two people share it", async () => {
    as(on);
    const made = await add({ name: "Test Naam", pan: "", phone: "9000000011" });
    expect(made.status, JSON.stringify(made.body)).toBeLessThan(300);
    id = made.body.id;
    expect((await add({ name: "Test Naam" })).status).toBeLessThan(300);
    const [c] = (await q(sql`SELECT pan, dedup_pan, rta_nopan_key, status, rm_id FROM investors WHERE id = ${id}::uuid`)).rows;
    // No import key: the nightly clean-up of empty placeholders never takes it.
    expect(c).toEqual({ pan: null, dedup_pan: false, rta_nopan_key: null, status: "active", rm_id: owner[on] });
  }, 60_000);

  it("still needs a PAN for a minor, and in every other firm", async () => {
    expect((await add({ name: "Test Minor", investorCategory: "minor" })).body.field).toBe("pan");
    as(off);
    expect(await add({ name: "Test Naam" })).toMatchObject({ status: 400, body: { error: "PAN is required." } });
    as(on);
  }, 60_000);

  it("keeps a PAN that is typed to one client", async () => {
    expect((await add({ name: "Test Pan", pan: "ABCPX1234Q" })).status).toBeLessThan(300);
    expect((await add({ name: "Test Pan Two", pan: "ABCPX1234Q" })).status).toBe(409);
  }, 60_000);

  it("is found by the same mobile", async () => {
    const r = await post(import("@/app/api/leads/check-duplicate/route"), contactToCheck({ phone: "+91 90000 00011" }));
    expect(sameContactMessage(r.body)).toBe("Already in the CRM: client Test Naam (same mobile).");
  }, 60_000);

  it("shows covers in force, their premium, the next renewal and open claims", async () => {
    const { loadClientInsuranceFigures } = await import("@/lib/insurance/client-figures");
    const figures = () => withTenant(on, (tx) => loadClientInsuranceFigures(tx, on, id));
    expect(await figures()).toEqual({ policies: 0, inForce: 0, premium: 0, next: null, overdue: 0, claims: 0, openClaims: 0 });
    const day = (n: number) => addDays(istToday(), n);
    const policy = (type: string, status: string, premium: number, due: string, details = {}) => q(sql`
      INSERT INTO insurance_policies (tenant_id, investor_id, policy_type, plan_name, insurer, policy_number, status, annual_premium, next_premium_due_date, details)
      VALUES (${on}::uuid, ${id}::uuid, ${type}, 'Plan', 'Star', ${randomUUID()}, ${status}, ${premium}, ${due}::date, ${JSON.stringify(details)}::jsonb)`);
    await policy("health", "active", 10000, day(12));
    await policy("motor", "claim_filed", 5000, day(40));
    await policy("travel", "active", 1000, day(3), { renewable: "No" });
    await policy("fire", "active", 2000, day(-2));
    await policy("term", "lapsed", 9000, day(1));
    for (const status of ["query", "settled_fully"]) await q(sql`INSERT INTO insurance_claims (tenant_id, investor_id, proposer_name, insurer, claim_status) VALUES (${on}::uuid, ${id}::uuid, 'Test Naam', 'Star', ${status})`);
    expect(await figures()).toEqual({ policies: 5, inForce: 4, premium: 18000, next: { on: day(12), days: 12, what: "Health" }, overdue: 1, claims: 2, openClaims: 1 });
  }, 60_000);

  it("lists the client's own quotations and RFQs, to those who may see them", async () => {
    const [other] = (await q(sql`SELECT id FROM investors WHERE tenant_id = ${on}::uuid AND name = 'Test Pan'`)).rows as any[];
    const options = [{ insurer: "Star", premium: 12000 }, { insurer: "Care", premium: 11000 }];
    for (const client of [id, other.id]) expect((await post(import("@/app/api/insurance/quotations/route"), { policyType: "motor", nature: "new", client: { id: client, mobile: "9000000012" }, options })).status).toBe(201);
    const rfq = await post(import("@/app/api/insurance/rfq/route"), { client: { id }, policyType: "health", nature: "new", insurers: [{ insurer: "Star" }] });
    expect(rfq.status, JSON.stringify(rfq.body)).toBeLessThan(300);
    const quotes = await related(id, "list=quotations");
    expect(quotes.body.rows.map((r: any) => r.cells.slice(1).map((c: any) => c.text))).toEqual([["Care", "₹11,000", "Not sent"]]);
    const asked = await related(id, "list=rfqs");
    expect(asked.body.rows.map((r: any) => r.href)).toEqual([`/dashboard/opportunities/${rfq.body.opportunityId}`]);
    expect((await related(id, "list=rfqs&offset=1")).body.rows).toEqual([]);
    as(on, ["rm"], ["investor.view.all"]);
    expect((await related(id, "list=quotations")).status).toBe(400);
    as(on);
  }, 60_000);
});
