/**
 * Life Insurance and General Insurance (2026-11-30): every policy is on exactly
 * one side, the menu and tabs stay on that side without changing who may open
 * what, and the lists, claims, commission and exports filter the same way.
 */
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { POLICY_TYPES } from "@/db/schema/insurance";
import {
  DEFAULT_TYPE, GENERAL_TYPES, insuranceTabs, LIFE_TYPES, parseSegment, registerHref, segmentOfType,
  segmentTitle, typesOfSegment, withSegment,
} from "@/lib/insurance/segment";
import { claimSegmentSql, commissionSegmentSql, segmentTypeSql } from "@/lib/insurance/segment-sql";
import { PRODUCT_GROUPS } from "@/lib/insurance/book";
import { expandReplaced, INSURANCE_NAV_KEY, insuranceSideItem } from "@/lib/nav/insurance-items";
import { gatedNavKeyForPath } from "@/config/nav-access";
import { insuranceClaimsExport, insurancePoliciesExport, insuranceRenewalsExport } from "@/lib/export/modules/insurance-marketing";

const render = (q: SQL) => new PgDialect().sqlToQuery(q);

describe("which side a policy type is on", () => {
  it("puts every policy type on exactly one side", () => {
    expect([...LIFE_TYPES, ...GENERAL_TYPES].sort()).toEqual([...POLICY_TYPES].sort());
    expect(LIFE_TYPES.filter((t) => (GENERAL_TYPES as readonly string[]).includes(t))).toEqual([]);
    for (const t of POLICY_TYPES) expect(typesOfSegment(segmentOfType(t))).toContain(t);
  });

  it("is life for the five life types, general for health and everything else", () => {
    expect([...LIFE_TYPES]).toEqual(["term", "ulip", "endowment", "money_back", "life_other"]);
    for (const t of ["health", "critical_illness", "personal_accident", "group_health", "motor", "general_other"]) {
      expect(segmentOfType(t)).toBe("general");
    }
    expect(segmentOfType("something_new")).toBe("general");
    expect(segmentOfType(null)).toBe("general");
  });

  it("never splits a product group between the two sides", () => {
    for (const g of PRODUCT_GROUPS) expect(new Set(g.types.map(segmentOfType)).size).toBe(1);
  });

  it("starts a new policy on a type of its own side", () => {
    expect(segmentOfType(DEFAULT_TYPE.life)).toBe("life");
    expect(segmentOfType(DEFAULT_TYPE.general)).toBe("general");
  });

  it("reads only the two words from a link", () => {
    expect(parseSegment("life")).toBe("life");
    expect(parseSegment("general")).toBe("general");
    for (const v of [undefined, null, "", "health", "Life"]) expect(parseSegment(v)).toBeNull();
  });
});

describe("links and tabs", () => {
  it("keeps the side across the module's tabs", () => {
    expect(insuranceTabs("life").map((t) => t.href)).toEqual([
      "/dashboard/insurance/life",
      "/dashboard/insurance/renewals?segment=life",
      "/dashboard/insurance-claims?segment=life",
      "/dashboard/insurance/protection-gap?segment=life",
      "/dashboard/insurance/commission?segment=life",
    ]);
  });

  it("is the combined module when no side is chosen", () => {
    expect(insuranceTabs(null).map((t) => t.href)).toEqual([
      "/dashboard/insurance", "/dashboard/insurance/renewals", "/dashboard/insurance-claims",
      "/dashboard/insurance/protection-gap", "/dashboard/insurance/commission",
    ]);
    expect(registerHref(null)).toBe("/dashboard/insurance");
    expect(segmentTitle(null, "Renewals", "Insurance Renewals")).toBe("Insurance Renewals");
    expect(segmentTitle("general", "Renewals", "Insurance Renewals")).toBe("General Insurance Renewals");
  });

  it("adds the side to a link that already has a query or an anchor", () => {
    expect(withSegment("/dashboard/insurance/new?edit=1", "general")).toBe("/dashboard/insurance/new?edit=1&segment=general");
    expect(withSegment("/dashboard/insurance-claims/1#documents", "life")).toBe("/dashboard/insurance-claims/1?segment=life#documents");
  });
});

describe("the sidebar", () => {
  const items = [
    { href: "/dashboard/proposals" },
    { href: "/dashboard/insurance/life", replaces: INSURANCE_NAV_KEY },
    { href: "/dashboard/insurance/general", replaces: INSURANCE_NAV_KEY },
  ];

  it("is gated by the one Insurance grant, so nobody gains or loses access", () => {
    for (const side of ["life", "general"]) {
      expect(gatedNavKeyForPath(`/dashboard/insurance/${side}`)).toBe(INSURANCE_NAV_KEY);
    }
    expect(gatedNavKeyForPath("/dashboard/insurance/renewals")).toBe("/dashboard/insurance/renewals");
    expect(gatedNavKeyForPath("/dashboard/insurance/commission")).toBe("/dashboard/insurance/commission");
  });

  it("puts both sides where a saved sidebar or pin had Insurance", () => {
    expect(expandReplaced(["/dashboard/goals", INSURANCE_NAV_KEY, "/dashboard/proposals"], items)).toEqual([
      "/dashboard/goals", "/dashboard/insurance/life", "/dashboard/insurance/general", "/dashboard/proposals",
    ]);
  });

  it("leaves a list alone when the person cannot see the new items, and never repeats one", () => {
    expect(expandReplaced([INSURANCE_NAV_KEY], [{ href: "/dashboard/proposals" }])).toEqual([INSURANCE_NAV_KEY]);
    expect(expandReplaced(["/dashboard/insurance/life", INSURANCE_NAV_KEY], items)).toEqual([
      "/dashboard/insurance/life", "/dashboard/insurance/general",
    ]);
  });

  it("keeps the side highlighted on the pages both share", () => {
    expect(insuranceSideItem("/dashboard/insurance/renewals", "life")).toBe("/dashboard/insurance/life");
    expect(insuranceSideItem("/dashboard/insurance-claims", "general")).toBe("/dashboard/insurance/general");
    expect(insuranceSideItem("/dashboard/insurance/abc", "general")).toBe("/dashboard/insurance/general");
    expect(insuranceSideItem("/dashboard/insurance/renewals", null)).toBeNull();
    expect(insuranceSideItem("/dashboard/investors", "life")).toBeNull();
  });
});

describe("the SQL", () => {
  it("is no condition at all when no side is chosen", () => {
    for (const q of [segmentTypeSql(sql`p.policy_type`, null), claimSegmentSql(sql`c.policy_id`, "t", null), commissionSegmentSql("ce", null)]) {
      expect(render(q)).toMatchObject({ sql: "TRUE", params: [] });
    }
  });

  it("takes the life types for Life and everything else for General", () => {
    const life = render(segmentTypeSql(sql`p.policy_type`, "life"));
    const general = render(segmentTypeSql(sql`p.policy_type`, "general"));
    expect(life.sql).toContain("COALESCE(p.policy_type, '') IN (");
    expect(general.sql).toContain("COALESCE(p.policy_type, '') NOT IN (");
    expect(life.params).toEqual([...LIFE_TYPES]);
    expect(general.params).toEqual([...LIFE_TYPES]);
  });
});

describe("exports follow the page", () => {
  const session = { tenantId: randomUUID(), userId: randomUUID(), roles: ["owner"], permissions: null, branchId: null } as any;
  const where = async (m: { where?: any }, params: Record<string, string>) => {
    const conds: SQL[] = await m.where({} as any, session, new URLSearchParams(params));
    return render(sql.join(conds, sql` AND `));
  };

  for (const m of [insurancePoliciesExport, insuranceRenewalsExport]) {
    it(`${m.key}: narrows to the side in the address, and only then`, async () => {
      expect((await where(m, { segment: "life" })).sql).toContain("COALESCE(p.policy_type, '') IN (");
      expect((await where(m, { segment: "general" })).sql).toContain("COALESCE(p.policy_type, '') NOT IN (");
      expect((await where(m, {})).sql).not.toContain("COALESCE(p.policy_type, '')");
    });
  }

  it("insurance-claims: by the linked policy", async () => {
    expect((await where(insuranceClaimsExport, { segment: "life" })).sql).toContain("seg_p.id = c.policy_id");
    expect((await where(insuranceClaimsExport, { segment: "general" })).sql).toContain("NOT EXISTS");
    expect((await where(insuranceClaimsExport, {})).sql).not.toContain("seg_p");
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("the SQL against the real schema", () => {
  it("runs for policies, claims and commission entries", async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    const { withSystem } = await import("@/db/client");
    const tenant = randomUUID();
    await withSystem(async (tx) => {
      for (const side of ["life", "general"] as const) {
        const counts = await tx.execute(sql`
          SELECT
            (SELECT count(*)::int FROM insurance_policies p WHERE p.tenant_id = ${tenant}::uuid AND ${segmentTypeSql(sql`p.policy_type`, side)}) AS policies,
            (SELECT count(*)::int FROM insurance_claims WHERE tenant_id = ${tenant}::uuid AND ${claimSegmentSql(sql`insurance_claims.policy_id`, tenant, side)}) AS claims,
            (SELECT count(*)::int FROM insurance_commission_entries ce WHERE ce.tenant_id = ${tenant}::uuid AND ${commissionSegmentSql("ce", side)}) AS entries,
            (SELECT count(*)::int FROM insurance_commission_entries WHERE tenant_id = ${tenant}::uuid AND ${commissionSegmentSql("insurance_commission_entries", side)}) AS totals
        `);
        expect(counts.rows[0]).toMatchObject({ policies: 0, claims: 0, entries: 0, totals: 0 });
      }
    });
  });
});
