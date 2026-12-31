/** The policy sheet (firms with policy care): words, due dates, and clients without a PAN. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { byName, clientIn, dueIn, frequencyIn, statusIn } from "@/lib/insurance/policy-care/import-core";

const at = vi.hoisted(() => ({ T: "", U: "", care: true }));
vi.mock("@/lib/auth/session", async (load) => ({ ...(await load<object>()), requireSession: async () => ({ tenantId: at.T, userId: at.U, roles: ["owner"], permissions: undefined, branchId: null, name: "T", email: "t@example.test" }) }));
vi.mock("@/lib/auth/license", async (load) => ({ ...(await load<object>()), assertActiveLicense: async () => {}, loadTenantLicense: async () => ({ featureFlags: { insurancePolicyCare: at.care } }) }));

describe("reading a policy sheet", () => {
  it("takes half-yearly for what it is", () => {
    expect(["Half-Yearly", "Semi annual", "Yearly", "", "Quarterly", "Monthly", "Single Premium", "Weekly"].map(frequencyIn)).toEqual(["semi_annual", "semi_annual", "annual", "annual", "quarterly", "monthly", "single", null]);
  });
  it("never reads an unknown status as in force", () => {
    expect(["Expired", "Not Renewed", "In Force", "Cancelled", "Renewed", "", "??", "Zebra", "Inactive"].map((v) => statusIn(v, false))).toEqual(["lapsed", "lapsed", "active", "cancelled", "active", "active", "active", null, "lapsed"]);
    expect(["Renewed", "", "Active"].map((v) => statusIn(v, true))).toEqual(["matured", "lapsed", "active"]);
  });
  it("a yearly cover falls due when it ends; a life policy does not", () => {
    expect([dueIn("motor", null, "2027-01-05"), dueIn("motor", "2027-01-01", "2027-01-05"), dueIn("term", null, "2050-01-05")]).toEqual(["2027-01-05", "2027-01-01", null]);
  });
  it("finds a client by name, and by mobile when two share it", () => {
    const k = byName([{ id: "a", name: "Asha Shah", phones: ["+91 90000 00001"] }, { id: "b", name: "SHAH ASHA", phones: ["9000000002"] }, { id: "c", name: "Ravi Rao", phones: [] }]);
    expect([clientIn(k, "Mr. Ravi Rao", ""), clientIn(k, "Asha Shah", "09000000002")]).toEqual([{ id: "c" }, { id: "b" }]);
    expect([clientIn(k, "Asha Shah", ""), clientIn(k, "Nobody Here", "")]).toEqual([{ error: expect.stringMatching(/more than one/) }, { error: expect.stringMatching(/no client/) }]);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("importing it", () => {
  let client: typeof import("@/db/client");
  const mapping = { Client: "holderName", PAN: "clientPan", Insurer: "insurer", Plan: "planName", No: "policyNumber", Type: "policyType", Ends: "maturityDate", Freq: "premiumFrequency", Status: "status" };
  const send = async (rows: unknown[], map: object = mapping) => {
    const { POST } = await import("@/app/api/insurance/import/commit/route");
    const r = await POST(new NextRequest("http://localhost/api/insurance/import/commit", { method: "POST", body: JSON.stringify({ mapping: map, rows }) }));
    return { status: r.status, body: await r.json() };
  };
  const row = (o: object) => ({ Client: "Asha Shah", PAN: "", Insurer: "Bajaj", Plan: "Car", No: "", Type: "Motor", Ends: "2099-05-01", Freq: "Half Yearly", Status: "Active", ...o });
  const saved = async (no: string) => (await client.withTenant(at.T, (tx) => tx.execute(sql`SELECT premium_frequency AS freq, status, next_premium_due_date::text AS due FROM insurance_policies WHERE policy_number = ${no}`))).rows[0];

  beforeAll(async () => {
    client = await import("@/db/client");
    at.T = randomUUID(); at.U = randomUUID();
    await client.withSystem(async (tx) => {
      await tx.execute(sql`INSERT INTO tenants (id, display_name, legal_name) VALUES (${at.T}::uuid, 'Import test', 'Import test')`);
      await tx.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${at.U}::uuid, ${at.T}::uuid, ${`${at.U}@x.test`}, 'T', ARRAY['owner']::text[], 'active')`);
      await tx.execute(sql`INSERT INTO investors (tenant_id, name, pan, rm_id) VALUES (${at.T}::uuid, 'Asha Shah', 'ABCDE1234F', ${at.U}::uuid)`);
    });
  });
  afterAll(async () => { await client?.withSystem(async (tx) => { await tx.execute(sql`DELETE FROM tenants WHERE id = ${at.T}::uuid`); }).catch(() => {}); });

  it("saves the rows it understands and says why it left the others", async () => {
    const r = await send([row({ No: "A1" }), row({ No: "A2", Client: "", PAN: "abcde1234f" }), row({ No: "A3", Client: "Someone Else" }), row({ No: "A4", Status: "Zebra" })]);
    expect(r).toMatchObject({ status: 200, body: { inserted: 2, errored: 2 } });
    expect(await saved("A1")).toEqual({ freq: "semi_annual", status: "active", due: "2099-05-01" });
    expect(await saved("A2")).toBeTruthy();
  });
  it("is as it was for a firm without policy care", async () => {
    at.care = false;
    expect((await send([row({})], { ...mapping, PAN: "" })).status).toBe(400);
    expect((await send([row({ No: "B1", PAN: "ABCDE1234F", Status: "Zebra" })])).body.inserted).toBe(1);
    expect(await saved("B1")).toEqual({ freq: "annual", status: "active", due: null });
  });
});
