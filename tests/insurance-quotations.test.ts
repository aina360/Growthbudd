/** The Quotations page: where the client stands, the tiles, and which opportunities it lists. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { INSURANCE_DESK_MENU, MENU_HREFS, menuChoices, QUOTATIONS_HREF, RFQ_HREF } from "@/lib/nav/short-menu";
import { filterQuotations, offered, quotationStatus, quotationTiles, type QuotationRow } from "@/lib/insurance/rfq/quotations-core";

vi.mock("@/lib/auth/license", async (load) => ({
  ...(await load<typeof import("@/lib/auth/license")>()),
  loadTenantLicense: async () => ({ featureFlags: { insuranceRfq: true, insuranceJourneys: true } }),
}));

const DAY = "2026-12-31";
const opt = (insurer: string, premium: number, recommended = false) => ({ insurer, plan: null, premium, recommended });
const row = (o: Partial<QuotationRow> = {}): QuotationRow => ({
  opportunityId: "o", rfqNo: "RFQ-2627-0001", client: "Asha", policy: "Health", nature: "new", sumInsured: null, status: "open", stage: "gi_quotation", stageName: "Quotation prepared",
  lostReason: null, later: false, ownerId: "u", ownerName: "U", sharedOn: null, validTill: null, closedOn: null, policyNumber: null, options: [opt("Star", 100)], chosen: null, version: 1, rejected: null, next: null, ...o,
});

describe("where a quotation stands", () => {
  it("filters by the client's RM", () => {
    const rows = [row({ rmId: "a" }), row({ rmId: "b" }), row()];
    expect([filterQuotations(rows, { rm: ["a"] }, DAY), filterQuotations(rows, { rm: [] }, DAY)].map((x) => x.length)).toEqual([1, 3]);
  });
  it("follows what the client has and decided", () => {
    const at = (o: Partial<QuotationRow>) => quotationStatus(row(o), DAY);
    expect([at({}), at({ sharedOn: DAY }), at({ stage: "gi_review" }), at({ sharedOn: DAY, validTill: DAY }), at({ sharedOn: DAY, validTill: "2026-12-30" })])
      .toEqual(["draft", "client", "client", "client", "expired"]);
    // Once the client has chosen, the date the rates ran out no longer matters.
    expect([at({ stage: "gi_payment", validTill: "2026-12-30" }), at({ stage: "li_submitted" }), at({ status: "won", stage: "won" }), at({ status: "lost", stage: "lost" })])
      .toEqual(["approved", "approved", "won", "lost"]);
  });
  it("shows our suggestion, else the lowest", () => {
    expect(offered(row({ options: [opt("Star", 100), opt("Care", 90), opt("Niva", 120, true)] }))).toMatchObject({ option: { insurer: "Niva" }, suggested: true });
    expect(offered(row({ options: [opt("Star", 100), opt("Care", 90)] }))).toMatchObject({ option: { insurer: "Care" }, suggested: false });
    expect(offered(row({ options: [] }))).toBeNull();
  });
  it("opens each tile on exactly the rows it counted", () => {
    const rows = [
      row(), row({ sharedOn: DAY }), row({ sharedOn: DAY, validTill: "2027-01-03" }), row({ sharedOn: DAY, validTill: "2027-01-04" }), row({ sharedOn: DAY, validTill: "2026-12-01" }),
      row({ stage: "gi_sent" }), row({ status: "won", closedOn: "2026-12-02" }), row({ status: "won", closedOn: "2026-11-30" }), row({ status: "lost", closedOn: DAY }), row({ status: "lost", closedOn: DAY }),
    ];
    const t = quotationTiles(rows, DAY), n = (f: object) => filterQuotations(rows, f, DAY).length;
    expect(t).toEqual({ draft: 1, client: 3, soon: 1, expired: 1, approved: 1, wonThisMonth: 1, wonShare: 33 });
    expect([n({ stage: ["draft"] }), n({ stage: ["client"] }), n({ valid: "soon" }), n({ stage: ["expired"] }), n({ stage: ["approved"] }), n({ closed: "month", stage: ["won"] })])
      .toEqual([t.draft, t.client, t.soon, t.expired, t.approved, t.wonThisMonth]);
    expect([n({}), n({ status: "all" }), n({ status: "won" }), n({ closed: "month" })]).toEqual([6, 10, 2, 3]);
    expect(quotationTiles([row()], DAY).wonShare).toBeNull();
  });
  it("finds by client, insurer, RFQ or policy number", () => {
    const rows = [row({ policyNumber: "P/77" }), row({ client: "Bina", rfqNo: null, options: [opt("Care", 1)] })];
    expect(["asha", "care", "0001", "p/77", "zz"].map((q) => filterQuotations(rows, { q }, DAY).length)).toEqual([1, 1, 1, 1, 0]);
  });
});

it("sits beside the RFQs in the menu, only for a firm that has them", () => {
  const has = (rfq: boolean) => menuChoices(true, rfq).flatMap((g) => g.items.map((i) => i.href)).filter((h) => h === RFQ_HREF || h === QUOTATIONS_HREF);
  expect([has(false), has(true)]).toEqual([[], [RFQ_HREF, QUOTATIONS_HREF]]);
  expect(MENU_HREFS.has(QUOTATIONS_HREF)).toBe(true);
  expect(INSURANCE_DESK_MENU.indexOf(QUOTATIONS_HREF)).toBe(INSURANCE_DESK_MENU.indexOf(RFQ_HREF) + 1);
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("the list on a database", () => {
  const T = crypto.randomUUID(), OWNER = crypto.randomUUID(), RM = crypto.randomUUID(), OTHER = crypto.randomUUID(), C = crypto.randomUUID();
  const session = (id: string, role: string) => ({ userId: id, tenantId: T, branchId: null, roles: [role], permissions: role === "rm" ? ["investor.view.assigned", "insurance.quotes.view"] : undefined, email: "a@x.test", name: "A" }) as unknown as SessionUser;
  let db: typeof import("@/db/client"), svc: typeof import("@/lib/insurance/rfq/service"), quo: typeof import("@/lib/insurance/rfq/quotations");
  const run = <R>(fn: (tx: any) => Promise<R>) => db.withTenant(T, fn);
  const O = { asked: crypto.randomUUID(), quoted: crypto.randomUUID(), direct: crypto.randomUUID(), life: crypto.randomUUID(), old: crypto.randomUUID(), mf: crypto.randomUUID() };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    db = await import("@/db/client");
    svc = await import("@/lib/insurance/rfq/service");
    quo = await import("@/lib/insurance/rfq/quotations");
    await run(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      await tx.execute(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${T}::uuid, 'Quotation test', 'Quotation test', ${`ARN-${T.slice(0, 8)}`})`);
      for (const [id, role] of [[OWNER, "owner"], [RM, "rm"], [OTHER, "rm"]]) await tx.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${T}::uuid, ${`${id}@x.test`}, ${`${role} (WCA)`}, ARRAY[${role}]::text[], 'active')`);
      await tx.execute(sql`INSERT INTO investors (id, tenant_id, name, status, rm_id) VALUES (${C}::uuid, ${T}::uuid, 'Asha Test', 'active', ${RM}::uuid)`);
      const opp = (id: string, product: string, o: { status?: string; steps?: object; ago?: number; pipeline?: string } = {}) => tx.execute(sql`
        INSERT INTO client_opportunities (id, tenant_id, investor_id, product, pipeline, status, owner_id, step_details, won_at)
        VALUES (${id}::uuid, ${T}::uuid, ${C}::uuid, ${product}, ${o.pipeline ?? "insurance"}, ${o.status ?? "open"}, ${RM}::uuid, ${JSON.stringify(o.steps ?? {})}::jsonb,
                ${o.status === "won" ? sql`now() - make_interval(days => ${o.ago ?? 0}::int)` : sql`NULL`})`);
      const rfq = async (o: string, no: string, premium: number | null) => {
        const id = crypto.randomUUID();
        await tx.execute(sql`INSERT INTO insurance_rfqs (id, tenant_id, opportunity_id, rfq_no, policy_type, valid_till) VALUES (${id}::uuid, ${T}::uuid, ${o}::uuid, ${no}, 'motor', '2099-01-01')`);
        await tx.execute(sql`INSERT INTO insurance_rfq_quotes (tenant_id, rfq_id, insurer, status, premium, recommended) VALUES (${T}::uuid, ${id}::uuid, 'Tata', ${premium ? "quoted" : "awaited"}, ${premium}, ${premium != null}), (${T}::uuid, ${id}::uuid, 'Bajaj', 'declined', NULL, false)`);
      };
      await opp(O.asked, "general_insurance"); await rfq(O.asked, "R-1", null);
      await opp(O.quoted, "health_insurance"); await rfq(O.quoted, "R-2", 5000);
      const quotes = [{ insurer: "Star", plan: "Optima", premium: 9000 }, { insurer: "Care", premium: 8000 }];
      await opp(O.direct, "other_insurance", { status: "won", steps: { gi_quotation: { quotes }, gi_review: { chosen: quotes[0] } } });
      await opp(O.old, "health_insurance", { status: "won", ago: 400, steps: { gi_quotation: { quotes } } });
      await opp(O.life, "life_insurance", { steps: { li_quotation: { quotes: [{ insurer: "LIC", premium: 1200 }], chosen: { insurer: "LIC", premium: 1200 } } } });
      await opp(O.mf, "mf_sip", { pipeline: "mf", steps: { gi_quotation: { quotes } } });
      await tx.execute(sql`INSERT INTO insurance_policies (tenant_id, investor_id, policy_number, insurer, plan_name, policy_type, status, details)
        VALUES (${T}::uuid, ${C}::uuid, 'NEW-1', 'Star', 'Optima', 'health', 'active', ${JSON.stringify({ opportunityId: O.direct })}::jsonb)`);
    });
  }, 60_000);
  afterAll(async () => {
    await run(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      for (const t of ["insurance_rfqs", "opportunity_history", "client_opportunities", "insurance_policies", "audit_log", "investors"]) await tx.execute(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${T}::uuid`).catch(() => {});
    }).catch(() => {});
  });

  it("lists what has a premium, from an RFQ or entered without one, and nothing older than a year", async () => {
    const rows = await run((tx) => quo.loadQuotationRows(tx, session(OWNER, "owner")));
    const by = new Map(rows.map((r) => [r.opportunityId, r]));
    expect([...by.keys()].sort()).toEqual([O.quoted, O.direct, O.life].sort());
    expect(by.get(O.quoted)).toMatchObject({ rfqNo: "R-2", policy: "Motor", ownerName: "rm", validTill: "2099-01-01", options: [{ insurer: "Tata", premium: 5000, recommended: true }], chosen: null });
    expect(by.get(O.direct)).toMatchObject({ rfqNo: null, status: "won", policyNumber: "NEW-1", chosen: { insurer: "Star", premium: 9000 }, options: [{ insurer: "Star", plan: "Optima" }, { insurer: "Care" }] });
    expect(by.get(O.life)!.options).toEqual([{ insurer: "LIC", plan: null, premium: 1200, recommended: false }]);
  });
  it("shows a person only their own clients' quotations", async () => {
    const n = async (id: string) => (await run((tx) => quo.loadQuotationRows(tx, session(id, "rm")))).length;
    expect([await n(RM), await n(OTHER)]).toEqual([3, 0]);
  });
  it("is with the client once marked sent, and the first date stands", async () => {
    const { clientOpportunities } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const mark = (id: string) => run(async (tx) => svc.markShared(tx, session(RM, "rm"), (await tx.select().from(clientOpportunities).where(eq(clientOpportunities.id, id)))[0]));
    const sentAt = async () => (await run((tx) => tx.execute(sql`SELECT shared_at::text AS at FROM insurance_rfqs WHERE opportunity_id = ${O.quoted}::uuid`)) as any).rows[0].at;
    await expect(mark(O.asked)).rejects.toMatchObject({ status: 409 });
    expect(await sentAt()).toBeNull();
    await mark(O.quoted);
    const first = await sentAt();
    await mark(O.quoted);
    expect(first && (await sentAt()) === first).toBe(true);
    const [r] = (await run((tx) => quo.loadQuotationRows(tx, session(OWNER, "owner")))).filter((x) => x.opportunityId === O.quoted);
    expect(quotationStatus(r, DAY)).toBe("client");
  });
});
