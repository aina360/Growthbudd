import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { can, type Capability } from "@/lib/auth/rbac";
import { CAPABILITY_GROUPS } from "@/lib/auth/capability-catalog";
import { isMoneyPath, MONEY_WIDGETS, seesAmounts } from "@/lib/auth/money-access";
import { MONEY_LISTS, maskAmounts } from "@/lib/investors/amounts";
import { claimForViewer, policyForViewer } from "@/lib/insurance/privacy";
import { SYSTEM_WIDGETS } from "@/lib/dashboards/system/catalog";
import { SYSTEM_DASHBOARDS } from "@/lib/dashboards/system/definitions";
import { isRelatedListKey } from "@/lib/investors/related-lists";
import { SESSION_COOKIE, signSession } from "@/lib/auth/jwt";
import { middleware } from "@/middleware";
import { investorCatalog } from "@/lib/filter/catalog";
import { isAmountField } from "@/lib/filter/amount-fields";

/** One firm, two businesses: insurance work and clients' investment amounts are separate permissions (2026-12-30). */

const NEW: Capability[] = [
  "investor.amounts.view", "insurance.claims.view", "insurance.claims.write", "insurance.papers.view",
  "insurance.commission.view", "insurance.quotes.view", "insurance.quotes.write",
];
/** Somebody who only does insurance, and somebody who only does investments. */
const INSURANCE = { roles: ["insurance_team"], permissions: ["investor.view.assigned", "insurance.view", "insurance.write", "insurance.claims.view", "insurance.claims.write", "insurance.papers.view"] };
const INVESTMENTS = { roles: ["rm"], permissions: ["investor.view.assigned", "investor.amounts.view", "transactions.view"] };

describe("who holds the new permissions", () => {
  it("nobody loses anything by default: they follow the permission each was split from", () => {
    for (const r of ["owner", "rm", "branch_head", "back_office", "ops", "compliance", "marketing", "team_member", "insurance_team", "service_team"]) {
      expect(can([r], "insurance.claims.view"), r).toBe(can([r], "insurance.view"));
      expect(can([r], "insurance.papers.view"), r).toBe(can([r], "insurance.view"));
      expect(can([r], "insurance.commission.view"), r).toBe(can([r], "insurance.view"));
      expect(can([r], "insurance.claims.write"), r).toBe(can([r], "insurance.write"));
      expect(seesAmounts({ roles: [r] }), r).toBe(true);
    }
  });

  it("a custom list decides for that person; the owner always has them", () => {
    expect(seesAmounts(INSURANCE)).toBe(false);
    expect(seesAmounts(INVESTMENTS)).toBe(true);
    expect(can(INVESTMENTS.roles, "insurance.claims.view", INVESTMENTS.permissions)).toBe(false);
    for (const c of NEW) expect(can(["owner"], c, ["task.edit.all"]), c).toBe(true);
  });

  it("each is offered on the Team Members permissions screen", () => {
    const keys = CAPABILITY_GROUPS.flatMap((g) => g.items.map((i) => i.key));
    for (const c of NEW) expect(keys).toContain(c);
  });

  it("the migration hands customised people what their old permissions covered", () => {
    const sql = readFileSync(join(process.cwd(), "drizzle", "migrations", "0433_insurance_and_amounts_permissions.sql"), "utf8");
    for (const c of NEW) expect(sql).toContain(`'${c}'`);
    expect(sql).toContain("sessions_invalid_after = now()");
  });
});

describe("pages and routes that are only money", () => {
  it("are recognised by path", () => {
    for (const p of ["/dashboard/sips", "/dashboard/sips/abc", "/dashboard/transactions", "/dashboard/reports/net-sales", "/dashboard/portfolio-intelligence",
      "/api/sips", "/api/transactions/export", "/api/investors/abc/valuation", "/api/investors/abc/statement/pdf", "/api/families/abc/statement/pdf", "/api/ai/chats/abc/messages"]) {
      expect(isMoneyPath(p), p).toBe(true);
    }
    for (const p of ["/dashboard", "/dashboard/investors/abc", "/dashboard/insurance", "/dashboard/insurance-claims/abc", "/dashboard/families", "/dashboard/tasks",
      "/dashboard/reports/insurance-claims", "/dashboard/no-access", "/api/investors/abc", "/api/insurance", "/api/insurance-claims/abc", "/api/search"]) {
      expect(isMoneyPath(p), p).toBe(false);
    }
  });

  it("every listed path exists", () => {
    const src = readFileSync(join(process.cwd(), "src", "lib", "auth", "money-access.ts"), "utf8");
    const list = (name: string) => [...src.split(`const ${name} = [`)[1].split("];")[0].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    for (const p of list("PAGES")) expect(existsSync(join(process.cwd(), "src", "app", "dashboard", p)), p).toBe(true);
    for (const p of list("ROUTES")) expect(existsSync(join(process.cwd(), "src", "app", "api", p)), p).toBe(true);
  });

  it("the cards and role dashboards named are real ones", () => {
    const keys = new Set(SYSTEM_WIDGETS.map((w) => w.key));
    for (const w of MONEY_WIDGETS) expect(keys.has(w), w).toBe(true);
    expect(SYSTEM_DASHBOARDS.filter((d) => d.money).map((d) => d.key).sort()).toEqual(["branch_head", "owner", "rm"]);
  });
});

describe("the middleware", () => {
  let insurance = "", investments = "";
  const base = { userId: "00000000-0000-4000-8000-000000000001", tenantId: "00000000-0000-4000-8000-000000000002", branchId: null, name: "T", email: "t@example.com", sid: "s" };
  beforeAll(async () => {
    process.env.NEXTAUTH_SECRET ||= "test-secret-test-secret-test-secret-123";
    insurance = await signSession({ ...base, ...INSURANCE } as never);
    investments = await signSession({ ...base, ...INVESTMENTS } as never);
  });
  const call = (path: string, token: string) => middleware(new NextRequest(`http://localhost:3000${path}`, { headers: { cookie: `${SESSION_COOKIE}=${token}` } }));

  it("opens a list without a filter that asks about AUM or a SIP", async () => {
    const af = (field: unknown, op = "gte") => encodeURIComponent(JSON.stringify({ type: "group", op: "AND", children: [{ type: "group", op: "OR", children: [{ type: "predicate", field, op, value: 1 }] }] }));
    const aum = af({ kind: "attr", path: "aum" });
    const page = await call(`/dashboard/investors?af=${aum}&q=shah`, insurance);
    expect(page.status).toBe(307);
    expect(page.headers.get("location")).toBe("http://localhost:3000/dashboard/investors?q=shah");
    expect((await call(`/api/export/investors?af=${aum}`, insurance)).status).toBe(403);
    const throughSip = af({ kind: "rel", rel: "sips", predicate: { type: "predicate", field: { kind: "attr", path: "amount" }, op: "gte", value: 5000 } });
    expect((await call(`/dashboard/investors?af=${throughSip}`, insurance)).status).toBe(307);
    // An insurance figure, any other field, and a person who sees amounts are left alone.
    expect((await call(`/dashboard/insurance?af=${af({ kind: "attr", path: "sum_assured" })}`, insurance)).headers.get("location")).toBeNull();
    expect((await call(`/dashboard/investors?af=${af({ kind: "attr", path: "name" }, "contains")}`, insurance)).headers.get("location")).toBeNull();
    expect((await call(`/dashboard/investors?af=${aum}`, investments)).headers.get("location")).toBeNull();
  });

  it("knows every money field a client can be filtered by", () => {
    const money = investorCatalog.fields.filter((x) => x.type === "currency" && !isAmountField(x.key)).map((x) => x.key);
    expect(money).toEqual([]);
  });

  it("refuses a saved report's rows, as its page is refused", async () => {
    expect((await call("/api/reports/saved/7ca9b8d5-1245-473d-b247-ddc2f26404e8/run", insurance)).status).toBe(403);
    expect((await call("/api/reports/saved/7ca9b8d5-1245-473d-b247-ddc2f26404e8/run", investments)).status).not.toBe(403);
  });

  it("refuses a money route and page to someone without the permission", async () => {
    expect((await call("/api/sips", insurance)).status).toBe(403);
    const page = await call("/dashboard/sips", insurance);
    expect(page.headers.get("location")).toContain("/dashboard/no-access");
  });

  it("lets everything else through, and lets the others in", async () => {
    expect((await call("/api/insurance", insurance)).status).toBe(200);
    expect((await call("/dashboard/insurance", insurance)).headers.get("location")).toBeNull();
    expect((await call("/api/sips", investments)).status).toBe(200);
  });

  it("says no access on an insurance page to someone without that part of insurance", async () => {
    for (const p of ["/dashboard/insurance", "/dashboard/insurance/x", "/dashboard/insurance-claims/x"]) {
      expect((await call(p, investments)).headers.get("location"), p).toContain("/dashboard/no-access");
    }
    // Who has no cover is not a policy record: open as before, without the AUM.
    expect((await call("/dashboard/insurance/protection-gap", investments)).headers.get("location")).toBeNull();
    // This person has claims and policies, not commission.
    expect((await call("/dashboard/insurance-claims", insurance)).headers.get("location")).toBeNull();
    expect((await call("/dashboard/insurance/commission", insurance)).headers.get("location")).toContain("/dashboard/no-access");
  });
});

describe("a record that also carries money", () => {
  const body = { investor: { id: "1", name: "A", aum: "500000", activeSipAmount: "5000", family: { familyAum: 9 } }, folios: [{ id: "f" }], sips: [{ id: "s" }], tasks: [{ id: "t", title: "Call" }] };

  it("goes out blank for someone who may not read it, whole for someone who may", () => {
    const seen = maskAmounts(INSURANCE, body);
    expect(seen.investor).toMatchObject({ id: "1", name: "A", aum: null, activeSipAmount: null, family: { familyAum: null } });
    expect(seen.folios).toEqual([]);
    expect(seen.sips).toEqual([]);
    expect(seen.tasks).toEqual(body.tasks);
    expect(maskAmounts(INVESTMENTS, body)).toBe(body);
    expect(body.investor.aum).toBe("500000");
  });

  it("blanks a figure by its name, whatever the route called it", () => {
    expect(maskAmounts(INSURANCE, { combined_sip: "86421.00", avgAum: 5, active_sip_count: 2, sip_date: "5", sip_id: "7", sipStatus: "active", members: 4 }))
      .toEqual({ combined_sip: null, avgAum: null, active_sip_count: 2, sip_date: "5", sip_id: "7", sipStatus: "active", members: 4 });
  });

  it("keeps a count, blanks a list", () => {
    expect(maskAmounts(INSURANCE, { folios: 3, sips: [1] })).toEqual({ folios: 3, sips: [] });
  });

  // A new screen that reads a client's AUM must be refused by path, or ask the rule.
  it("every page and route that reads clients' AUM applies the rule", () => {
    const NO_FIGURE_SHOWN = [
      "api/leads/check-duplicate/route.ts", "api/mobile/reviews-cleanup/route.ts", // sort by it only
      "api/investors/unmerge/route.ts", // puts back what the merge took
    ];
    const READS = /\b(i|inv|investors|c|cl|e|s)\.(aum|activeSipAmount|active_sip_amount)\b|SUM\((i\.|inv\.)?aum/;
    const RULE = /seesAmounts|maskAmounts|amountFields|requireAmounts/;
    const walk = (dir: string): string[] => readdirSync(join(process.cwd(), dir), { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : /^(page|route)\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
    const missing = [...walk("src/app/dashboard"), ...walk("src/app/api")].filter((file) => {
      const path = file.replace("src/app", "").replace(/\/(page|route)\.tsx?$/, "").replace(/\[[^\]]+\]/g, "x");
      if (/^\/api\/(super-admin|admin|public|webhooks|cron|internal|client)\//.test(path) || isMoneyPath(path)) return false;
      const text = readFileSync(join(process.cwd(), file), "utf8");
      return READS.test(text) && !RULE.test(text) && !NO_FIGURE_SHOWN.some((x) => file.endsWith(x));
    });
    expect(missing).toEqual([]);
  });

  it("keeps dates as dates", () => {
    const at = new Date("2026-12-30T00:00:00Z");
    expect(maskAmounts(INSURANCE, { at }).at).toBe(at);
  });

  it("the client page's money lists are real lists", () => {
    for (const k of MONEY_LISTS.filter((k) => !["goals", "mutual_funds", "equity"].includes(k))) expect(isRelatedListKey(k), k).toBe(true);
  });
});

describe("claim papers and commission", () => {
  it("are blank for someone who may not see them", () => {
    const claim = { id: "c", documents: [{ name: "Discharge summary" }] };
    const policy = { id: "p", commissionPaisa: "5400", annualPremium: "20000" };
    expect(claimForViewer(INVESTMENTS, claim).documents).toEqual([]);
    expect(claimForViewer(INSURANCE, claim).documents).toHaveLength(1);
    expect(policyForViewer(INSURANCE, policy)).toEqual({ ...policy, commissionPaisa: null });
    expect(policyForViewer({ roles: ["owner"] }, policy)).toBe(policy);
  });
});
