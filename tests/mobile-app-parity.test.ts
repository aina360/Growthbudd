/** What the app's SIP list, inbox and device list read from the server. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ session: vi.fn(), tenant: vi.fn(), wheres: [] as any[], offsets: [] as number[] }));
vi.mock("@/lib/auth/session", () => ({ requireSession: mocks.session }));
vi.mock("@/db/client", () => ({ withTenant: mocks.tenant }));
vi.mock("@/lib/investors/access", () => ({ investorScopeCondition: vi.fn(), investorScopeSql: vi.fn(async () => (await import("drizzle-orm")).sql`TRUE`), loadViewableInvestor: vi.fn() }));
import { GET } from "@/app/api/sips/route";
import { deviceNameFromUA } from "@/lib/auth/issue-session";

const id = "11111111-1111-4111-8111-111111111111";
const row = { id, schemeName: "Flexi", amount: "500", status: "active", frequency: "monthly", investorId: null };
const chain = (rows: any[]): any => {
  const c: any = { then: (ok: any, no: any) => Promise.resolve(rows).then(ok, no) };
  for (const k of ["from", "leftJoin", "orderBy", "limit"]) c[k] = () => c;
  c.where = (w: any) => { mocks.wheres.push(w); return c; };
  c.offset = (n: number) => { mocks.offsets.push(n); return c; };
  return c;
};
const call = async (qs = "") => (await GET(new NextRequest(`http://x/api/sips${qs}`))).json();
const lastWhere = () => new PgDialect().sqlToQuery(mocks.wheres.at(-1));

beforeEach(() => {
  mocks.wheres.length = mocks.offsets.length = 0;
  mocks.session.mockResolvedValue({ tenantId: id, userId: id, roles: ["owner"], permissions: [] });
  mocks.tenant.mockImplementation(async (_t: string, fn: any) => fn({ select: (s: any) => chain("n" in s ? [{ n: 740 }] : [row]), execute: async () => ({ rows: [] }) }));
});

describe("GET /api/sips", () => {
  it("unfiltered reads as the app always read it, plus the total", async () => {
    const body = await call();
    expect(body.total).toBe(740);
    expect(body.sips[0]).toMatchObject({ id, amount: 500, investorName: null });
    expect(lastWhere().sql).not.toMatch(/ilike|frequency|consecutive_failures/i);
    expect(mocks.offsets).toEqual([0]);
  });
  it("searches the whole book, by value and never as a pattern", async () => {
    await call("?q=50%25_a&status=active,paused&frequency=weekly&offset=200");
    const w = lastWhere();
    expect(w.params).toEqual(expect.arrayContaining(["%50\\%\\_a%", "active", "paused", "weekly"]));
    expect(mocks.offsets).toEqual([200]);
  });
  it("at risk is a running SIP with a bounce", async () => {
    await call("?risk=1&offset=-5");
    expect(lastWhere().sql).toMatch(/NOT IN \('stopped', 'cancelled', 'rejected', 'expired'\)[\s\S]*EXISTS/);
    expect(mocks.offsets).toEqual([0]);
  });
});

it("the app's sign-ins are named as the app, a browser as a browser", () => {
  expect(deviceNameFromUA("okhttp/4.12.0")).toBe("Android app");
  expect(deviceNameFromUA("AinaGrowthOS/35 CFNetwork/1568.100.1 Darwin/24.0.0")).toBe("iPhone app");
  expect(deviceNameFromUA("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36")).toBe("Chrome on Windows");
});
