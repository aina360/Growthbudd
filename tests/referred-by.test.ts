/**
 * "Referred By" on a client (2026-12-08, migration 0323): a converted lead passes its referrer on,
 * the referrer lists them, a correction or a merge keeps both sides in step.
 *
 * The database part needs a migrated Postgres in TEST_DATABASE_URL; skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionUser } from "@/lib/auth/session";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("referred by — wiring", () => {
  it("both ways of converting a lead pass the referrer on", () => {
    expect(read("src/app/api/leads/[id]/convert/route.ts")).toContain("referrerFromLead(tx, session.tenantId, lead)");
    expect(read("src/lib/workflow-rules/actions.ts")).toContain("referrerFromLead(tx, tenantId, lead)");
  });

  it("the client page shows Referred By under Referrals", () => {
    const page = read("src/app/dashboard/investors/[id]/page.tsx");
    expect(page.indexOf("<ReferredBySection")).toBeGreaterThan(page.indexOf("<ReferralSection"));
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("referred by — the link", () => {
  let withSystem: typeof import("@/db/client").withSystem;
  let lib: typeof import("@/lib/investors/referred-by");
  let mergeInvestors: typeof import("@/lib/investors/merge").mergeInvestors;
  let sql: typeof import("drizzle-orm").sql;

  const tenant = randomUUID();
  const session = {
    tenantId: tenant, userId: randomUUID(), roles: ["owner"], branchId: null, permissions: [], name: "Owner", email: "o@t.in",
  } as unknown as SessionUser;

  const q = async <T = any>(text: ReturnType<typeof import("drizzle-orm").sql>) =>
    withSystem(async (tx) => (await tx.execute(text)).rows as T[]);
  const client = async (name: string) => {
    const id = randomUUID();
    await q(sql`INSERT INTO investors (id, tenant_id, name) VALUES (${id}::uuid, ${tenant}::uuid, ${name})`);
    return id;
  };
  const convertedLead = async (name: string, referrer: string, converted: string) => {
    const id = randomUUID();
    await q(sql`INSERT INTO leads (id, tenant_id, name) VALUES (${id}::uuid, ${tenant}::uuid, ${name})`);
    await q(sql`UPDATE leads SET referred_by_investor_id = ${referrer}::uuid, converted_investor_id = ${converted}::uuid WHERE id = ${id}::uuid`);
    return id;
  };
  const referrerOf = async (id: string) =>
    (await q<{ referred_by_investor_id: string | null; referral_client_name: string | null }>(
      sql`SELECT referred_by_investor_id, referral_client_name FROM investors WHERE id = ${id}::uuid`,
    ))[0];

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    lib = await import("@/lib/investors/referred-by");
    ({ mergeInvestors } = await import("@/lib/investors/merge"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Referred By Test', 'Referred By Test', ${"ARN-RB-" + tenant.slice(0, 6)})`);
  });

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of ["investor_merges", "audit_log", "leads"]) {
      await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    }
    await q(sql`UPDATE investors SET merged_into_id = NULL WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM investors WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("a lead's referrer becomes the new client's, by the client's own name", async () => {
    const asha = await client("Asha Shah");
    const passed = await withSystem((tx) => lib.referrerFromLead(tx, tenant, { referredByInvestorId: asha, referredByName: "Asha" }));
    expect(passed).toEqual({ referredByInvestorId: asha, referralClientName: "Asha Shah" });
    // A referrer who is not on the book stays a name, with no link.
    const typed = await withSystem((tx) => lib.referrerFromLead(tx, tenant, { referredByInvestorId: randomUUID(), referredByName: "A friend" }));
    expect(typed).toEqual({ referredByInvestorId: null, referralClientName: "A friend" });
  });

  it("an edit takes another client or a typed name, never the client themselves", async () => {
    const me = await client("Meena Patel");
    const them = await client("Ravi Patel");
    const edit = (body: Parameters<typeof lib.referredByEdit>[4], current: string | null = null) =>
      withSystem((tx) => lib.referredByEdit(tx, session, me, current, body));
    expect(await edit({})).toBeNull();
    expect(await edit({ referredByInvestorId: me })).toBe("self");
    expect(await edit({ referredByInvestorId: randomUUID() })).toBe("not_found");
    expect(await edit({ referredByInvestorId: them })).toEqual({ referredByInvestorId: them, referralClientName: "Ravi Patel" });
    expect(await edit({ referredByInvestorId: them }, them)).toBeNull();
    expect(await edit({ referredByInvestorId: null, referralClientName: " Neighbour " }, them))
      .toEqual({ referredByInvestorId: null, referralClientName: "Neighbour" });
  });

  it("the referrer lists a mapped client once, and a correction moves the lead too", async () => {
    const first = await client("First Referrer");
    const second = await client("Second Referrer");
    const viaLead = await client("Came Through A Lead");
    const mapped = await client("Mapped By Hand");
    const lead = await convertedLead("Came Through A Lead", first, viaLead);
    await q(sql`UPDATE investors SET referred_by_investor_id = ${first}::uuid WHERE id IN (${viaLead}::uuid, ${mapped}::uuid)`);

    const direct = await withSystem((tx) => lib.loadDirectReferrals(tx, tenant, first));
    expect(direct.map((d) => d.id)).toEqual([mapped]);

    await withSystem((tx) => lib.moveReferrerOnSourceLeads(tx, tenant, viaLead, { referredByInvestorId: second, referralClientName: "Second Referrer" }));
    const [row] = await q<{ referred_by_investor_id: string }>(sql`SELECT referred_by_investor_id FROM leads WHERE id = ${lead}::uuid`);
    expect(row.referred_by_investor_id).toBe(second);
  });

  it("migration 0323 fills clients already converted from a referred lead", async () => {
    const referrer = await client("Old Referrer");
    const converted = await client("Converted Earlier");
    await convertedLead("Converted Earlier", referrer, converted);
    const file = read("drizzle/migrations/0323_investor_referred_by.sql");
    const backfill = file.slice(file.indexOf("-- Clients already converted"));
    await withSystem(async (tx) => { await tx.execute(sql.raw(backfill)); });
    expect(await referrerOf(converted)).toEqual({ referred_by_investor_id: referrer, referral_client_name: "Old Referrer" });
  });

  it("a merge carries both directions to the kept record", async () => {
    const referrer = await client("Original Referrer");
    const kept = await client("Same Person");
    const twin = await client("SAME PERSON");
    const friend = await client("Friend Of Theirs");
    await q(sql`UPDATE investors SET referred_by_investor_id = ${referrer}::uuid, referral_client_name = 'Original Referrer' WHERE id = ${twin}::uuid`);
    await q(sql`UPDATE investors SET referred_by_investor_id = ${twin}::uuid, referral_client_name = 'SAME PERSON' WHERE id = ${friend}::uuid`);

    const res = await withSystem((tx) => mergeInvestors(tx, { tenantId: tenant, survivorId: kept, loserId: twin, byUserId: null, source: "manual" }));
    expect(res).toMatchObject({ ok: true });
    expect((await referrerOf(kept)).referred_by_investor_id).toBe(referrer);
    expect((await referrerOf(friend)).referred_by_investor_id).toBe(kept);
  });
});
