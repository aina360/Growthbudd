/** A lead takes its owner's branch, so the owner's branch head sees it (migration 0442, flag leadBranchFollowsOwner). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("a lead sits in its owner's branch — database", () => {
  const [on, off, pkg] = Array.from({ length: 3 }, () => randomUUID());
  const firm = { [on]: ids(), [off]: ids() };
  function ids() { return { head: randomUUID(), other: randomUUID(), admin: randomUUID(), rm: randomUUID(), noBranch: randomUUID() }; }
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO packages (id, key, name) VALUES (${pkg}::uuid, ${"lb-" + pkg.slice(0, 6)}, 'Lb')`);
    for (const t of [on, off]) {
      const f = firm[t];
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Lb', 'Lb', ${"ARN-LB-" + t.slice(0, 6)})`);
      await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status, feature_flags_override)
                  VALUES (${t}::uuid, ${pkg}::uuid, 'lb', 'active', ${JSON.stringify(t === on ? { leadBranchFollowsOwner: true } : {})}::jsonb)`);
      for (const [b, code] of [[f.head, "HO"], [f.other, "AH"]]) {
        await q(sql`INSERT INTO branches (id, tenant_id, name, code) VALUES (${b}::uuid, ${t}::uuid, ${code}, ${code})`);
      }
      for (const [u, b, role] of [[f.admin, f.head, "owner"], [f.rm, f.other, "branch_head"], [f.noBranch, null, "rm"]]) {
        await q(sql`INSERT INTO users (id, tenant_id, branch_id, email, name, roles, status)
                    VALUES (${u}::uuid, ${t}::uuid, ${b}::uuid, ${"lb-" + u!.slice(0, 8) + "@t.in"}, 'U', ARRAY[${role}]::text[], 'active')`);
      }
    }
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [on, off]) {
      for (const table of ["events_outbox", "leads", "users", "branches", "subscriptions"]) {
        await q(sql`DELETE FROM ${sql.raw(table)} WHERE tenant_id = ${t}::uuid`).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM packages WHERE id = ${pkg}::uuid`).catch(() => {});
  }, 60_000);

  const session = (t: string) => ({ tenantId: t, userId: firm[t].rm, branchId: firm[t].other, roles: ["branch_head", "rm"], permissions: null, email: "", name: "" }) as any;
  const create = (t: string, owner: string | null) => withTenant(t, async (tx) => {
    const id = randomUUID();
    await tx.execute(sql`INSERT INTO leads (id, tenant_id, branch_id, name, owner_id) VALUES (${id}::uuid, ${t}::uuid, ${firm[t].head}::uuid, 'Lead', ${owner}::uuid)`);
    return id;
  });
  const branchOf = (t: string, id: string) => withTenant(t, async (tx) =>
    (await tx.execute(sql`SELECT branch_id FROM leads WHERE id = ${id}::uuid`)).rows[0]!.branch_id);
  const headSees = async (t: string, id: string, mobile: boolean) => {
    const { leadScopeSql, loadViewableLead } = await import("@/lib/leads/access");
    const s = { ...session(t), mobile };
    return withTenant(t, async (tx) => {
      const listed = (await tx.execute(sql`SELECT 1 FROM leads WHERE id = ${id}::uuid AND ${leadScopeSql(s, "leads")}`)).rows.length === 1;
      return [listed, !!(await loadViewableLead(tx, s, id))];
    });
  };

  it("entered by the head office for a branch head: in their branch, and they see it on web and app", async () => {
    const id = await create(on, firm[on].rm);
    expect(await branchOf(on, id)).toBe(firm[on].other);
    expect(await headSees(on, id, false)).toEqual([true, true]);
    expect(await headSees(on, id, true)).toEqual([true, true]);
  });

  it("moves with the lead when it is given to someone else, and only then", async () => {
    const id = await create(on, firm[on].admin);
    expect(await branchOf(on, id)).toBe(firm[on].head);
    await withTenant(on, (tx) => tx.execute(sql`UPDATE leads SET owner_id = ${firm[on].rm}::uuid WHERE id = ${id}::uuid`));
    expect(await branchOf(on, id)).toBe(firm[on].other);
    await withTenant(on, (tx) => tx.execute(sql`UPDATE leads SET branch_id = ${firm[on].head}::uuid, owner_id = owner_id WHERE id = ${id}::uuid`));
    expect(await branchOf(on, id)).toBe(firm[on].head);
  });

  it("no owner, or an owner with no branch: the branch stays as entered", async () => {
    expect(await branchOf(on, await create(on, null))).toBe(firm[on].head);
    expect(await branchOf(on, await create(on, firm[on].noBranch))).toBe(firm[on].head);
  });

  it("a firm without the flag is unchanged", async () => {
    expect(await branchOf(off, await create(off, firm[off].rm))).toBe(firm[off].head);
  });
});
