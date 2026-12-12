/**
 * Referrals and Referred By, detailed (Akshar Invest, 2026-12-09): the switch, the
 * relationship list, what the client edit may write, and that migration 0332 is
 * for that firm.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const state = vi.hoisted(() => ({ flags: {} as Record<string, unknown> }));
vi.mock("@/lib/auth/license", () => ({ loadTenantLicense: async () => ({ featureFlags: state.flags, allowedFields: null }) }));

import { FEATURE_FLAGS, sanitizeFeatureFlagOverride } from "@/config/feature-flags";
import {
  REFERRAL_DETAILS_FLAG, ReferredByDetailsShape, referralDetailsEnabled, referredByDetailsPatch,
} from "@/lib/investors/referral-details";
import { REFERRAL_RELATIONS, relationChoices } from "@/lib/investors/referral-relations";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const body = z.object(ReferredByDetailsShape);

beforeEach(() => {
  state.flags = {};
});

describe("the switch", () => {
  it("is a flag a super admin can set for one firm", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === REFERRAL_DETAILS_FLAG && f.type === "boolean")).toBe(true);
    expect(sanitizeFeatureFlagOverride({ [REFERRAL_DETAILS_FLAG]: true })).toEqual({ [REFERRAL_DETAILS_FLAG]: true });
  });

  it("is on only for a firm that has it", async () => {
    const session = { tenantId: "t", roles: ["rm"] };
    expect(await referralDetailsEnabled(session)).toBe(false);
    state.flags = { [REFERRAL_DETAILS_FLAG]: "true" };
    expect(await referralDetailsEnabled(session)).toBe(false);
    state.flags = { [REFERRAL_DETAILS_FLAG]: true };
    expect(await referralDetailsEnabled(session)).toBe(true);
  });
});

describe("the relationship list", () => {
  it("is a dropdown of fixed choices, with a value already on file kept as it was entered", () => {
    expect(relationChoices("")).toEqual([...REFERRAL_RELATIONS]);
    expect(relationChoices("Friend")).toEqual([...REFERRAL_RELATIONS]);
    expect(relationChoices("uncle")).toEqual([...REFERRAL_RELATIONS, "uncle"]);
  });
});

describe("what a client edit may write", () => {
  it("takes a relationship from the list, a real PAN and a real mobile, or nothing", () => {
    expect(body.parse({ referredByRelation: "Friend", referredByPan: "abcde1234f", referredByMobile: "+91 98765 43210" })).toEqual({
      referredByRelation: "Friend", referredByPan: "abcde1234f", referredByMobile: "+91 98765 43210",
    });
    expect(body.parse({ referredByRelation: null, referredByPan: null, referredByMobile: null })).toEqual({
      referredByRelation: null, referredByPan: null, referredByMobile: null,
    });
    expect(body.safeParse({ referredByRelation: "Landlord" }).success).toBe(false);
    expect(body.safeParse({ referredByPan: "ABCDE12345" }).success).toBe(false);
    expect(body.safeParse({ referredByMobile: "12345" }).success).toBe(false);
  });

  it("keeps what was typed for someone who is not a client, PAN in capitals", () => {
    const core = { referredByInvestorId: null, referralClientName: "Meera Shah" };
    expect(referredByDetailsPatch({ referredByRelation: "Friend", referredByPan: "abcde1234f", referredByMobile: " 98765 43210 " }, core)).toEqual({
      referredByRelation: "Friend", referredByPan: "ABCDE1234F", referredByMobile: "98765 43210",
    });
    // A relationship alone, with the referrer untouched.
    expect(referredByDetailsPatch({ referredByRelation: "Colleague" }, null)).toEqual({ referredByRelation: "Colleague" });
    expect(referredByDetailsPatch({}, null)).toEqual({});
  });

  it("keeps nothing typed for a client — their PAN and mobile come from their own record", () => {
    const core = { referredByInvestorId: "11111111-1111-4111-8111-111111111111", referralClientName: "Asha" };
    expect(referredByDetailsPatch({ referredByRelation: "Sibling", referredByPan: "ABCDE1234F", referredByMobile: "9876543210" }, core)).toEqual({
      referredByRelation: "Sibling", referredByPan: null, referredByMobile: null,
    });
  });

  it("clears everything when the referrer is taken off", () => {
    expect(referredByDetailsPatch({ referredByRelation: "Friend" }, { referredByInvestorId: null, referralClientName: null })).toEqual({
      referredByRelation: null, referredByPan: null, referredByMobile: null,
    });
  });

  it("is ignored by the route for a firm without the switch, and never written straight from the body", () => {
    const route = read("src/app/api/investors/[id]/route.ts");
    expect(route).toContain("await referralDetailsEnabled(session)");
    expect(route).toContain("delete parse.data.referredByPan;");
    expect(route).toContain('for (const k of ["referredByRelation", "referredByPan", "referredByMobile"] as const) delete (fields as Record<string, unknown>)[k];');
    expect(route).toContain("...referredByDetailsPatch(parse.data, referredBy),");
  });
});

describe("the client page", () => {
  const page = read("src/app/dashboard/investors/[id]/page.tsx");
  it("reads the people's details only for a firm with the switch, under the licence's PAN and phone rules", () => {
    expect(page).toContain("license.featureFlags?.[REFERRAL_DETAILS_FLAG] === true");
    expect(page).toContain("{ pan: showPan, phone: showPhone }");
    expect(page).toContain("details={referralDetails ? data.people : undefined}");
  });
  it("shows a typed referrer's PAN masked", () => {
    expect(page).toContain("displayPan(inv.referredByPan)");
  });
});

describe("migration 0332", () => {
  const sqlText = read("drizzle/migrations/0332_referral_details_akshar.sql");
  it("adds the three columns and switches it on for ARN 110756 only, under the platform-admin context the RLS needs", () => {
    for (const c of ["referred_by_relation", "referred_by_pan", "referred_by_mobile"]) expect(sqlText).toContain(`ADD COLUMN IF NOT EXISTS ${c} text`);
    expect(sqlText).toContain(`'{"${REFERRAL_DETAILS_FLAG}": true}'::jsonb`);
    expect(sqlText).toContain("regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756'");
    expect(sqlText).toContain("app.is_platform_admin");
    expect(sqlText.match(/UPDATE subscriptions/g)).toHaveLength(1);
  });
});
