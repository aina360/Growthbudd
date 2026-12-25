/**
 * A family's own address (firm switch familyAddressAndCode, 2026-12-16):
 * every member takes it, and a new address on the head's record replaces it.
 *
 * The database half needs a migrated Postgres (TEST_DATABASE_URL, set in CI).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { cleanFamilyAddress, formatFamilyAddress } from "@/lib/families/address";

describe("family address", () => {
  it("is nothing when only the country was filled", () => {
    expect(cleanFamilyAddress({ line1: " ", city: "", country: "India" })).toBeNull();
    expect(cleanFamilyAddress(undefined)).toBeNull();
  });

  it("trims, and assumes India", () => {
    const a = cleanFamilyAddress({ line1: " 4 Alkapuri ", city: "Vadodara", pincode: "390007" });
    expect(a).toEqual({ line1: "4 Alkapuri", city: "Vadodara", pincode: "390007", country: "India" });
    expect(formatFamilyAddress(a)).toBe("4 Alkapuri, Vadodara, 390007, India");
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("members take the family's address and review frequency", () => {
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  let apply: typeof import("@/lib/families/shared-details").applyFamilySharedDetails;

  const tenant = randomUUID();
  const family = randomUUID();
  const head = randomUUID();
  const child = randomUUID();

  const rows = async () =>
    withSystem(async (tx) => {
      const r = (await tx.execute(sql`
        SELECT id, address->>'city' AS city, review_frequency FROM investors WHERE family_id = ${family}::uuid`)).rows as Array<{
        id: string; city: string | null; review_frequency: string | null;
      }>;
      const f = (await tx.execute(sql`SELECT address->>'city' AS city FROM families WHERE id = ${family}::uuid`)).rows[0] as { city: string };
      return { head: r.find((x) => x.id === head)!, child: r.find((x) => x.id === child)!, family: f };
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    const schema = await import("@/db/schema");
    ({ sql } = await import("drizzle-orm"));
    ({ applyFamilySharedDetails: apply } = await import("@/lib/families/shared-details"));

    await withSystem(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: tenant, legalName: "Addr Test", displayName: "Addr Test", arn: `ARN-AD-${tenant.slice(0, 6)}`,
      } as any);
      await tx.insert(schema.families).values({
        id: family, tenantId: tenant, headName: "Shah", familyName: "Shah Family",
        primaryInvestorId: head, reviewFrequency: "quarterly", address: { city: "Vadodara" },
      } as any);
      for (const [id, name, city] of [[head, "Head Shah", "Surat"], [child, "Child Shah", "Rajkot"]] as const) {
        await tx.insert(schema.investors).values({
          id, tenantId: tenant, name, pan: `ZZ${id.slice(0, 8)}`.toUpperCase(), familyId: family, address: { city },
        } as any);
      }
    });
  });

  it("gives the family's own address to everyone, the head included", async () => {
    await withSystem((tx) => apply(tx, { tenantId: tenant, familyId: family, actorUserId: null, reason: "mapped_to_family" }));
    const r = await rows();
    expect([r.head.city, r.child.city]).toEqual(["Vadodara", "Vadodara"]);
    expect([r.head.review_frequency, r.child.review_frequency]).toEqual(["quarterly", "quarterly"]);
  });

  it("follows a new address typed on the head's record", async () => {
    await withSystem(async (tx) => {
      await tx.execute(sql`UPDATE investors SET address = '{"city":"Anand"}'::jsonb WHERE id = ${head}::uuid`);
      await apply(tx, { tenantId: tenant, familyId: family, actorUserId: null, reason: "head_address_changed" });
    });
    const r = await rows();
    expect([r.family.city, r.head.city, r.child.city]).toEqual(["Anand", "Anand", "Anand"]);
  });

  it("a family with no review frequency takes the head's, and everyone follows", async () => {
    const { ensureFamilyReviewFrequency } = await import("@/lib/families/shared-details");
    await withSystem(async (tx) => {
      await tx.execute(sql`UPDATE families SET review_frequency = NULL WHERE id = ${family}::uuid`);
      await tx.execute(sql`UPDATE investors SET review_frequency = 'half_yearly' WHERE id = ${head}::uuid`);
      await tx.execute(sql`UPDATE investors SET review_frequency = 'monthly' WHERE id = ${child}::uuid`);
      const adopted = await ensureFamilyReviewFrequency(tx, tenant, family);
      expect(adopted).toBe(true);
      await apply(tx, { tenantId: tenant, familyId: family, actorUserId: null, reason: "mapped_to_family" });
      // One that already has a frequency is left alone.
      expect(await ensureFamilyReviewFrequency(tx, tenant, family)).toBe(false);
    });
    const r = await rows();
    expect([r.head.review_frequency, r.child.review_frequency]).toEqual(["half_yearly", "half_yearly"]);
  });

  it("leaves a member who has their own review frequency", async () => {
    await withSystem(async (tx) => {
      await tx.execute(sql`UPDATE families SET review_frequency = 'annual' WHERE id = ${family}::uuid`);
      await tx.execute(sql`UPDATE investors SET review_frequency = 'monthly', own_review_family_id = ${family}::uuid WHERE id = ${child}::uuid`);
      await apply(tx, { tenantId: tenant, familyId: family, actorUserId: null, reason: "family_review_changed" });
    });
    let r = await rows();
    expect([r.head.review_frequency, r.child.review_frequency]).toEqual(["annual", "monthly"]);

    // One set in another family does not count in this one.
    await withSystem(async (tx) => {
      await tx.execute(sql`UPDATE investors SET own_review_family_id = ${randomUUID()}::uuid WHERE id = ${child}::uuid`);
      await apply(tx, { tenantId: tenant, familyId: family, actorUserId: null, reason: "family_review_changed" });
    });
    r = await rows();
    expect(r.child.review_frequency).toBe("annual");
  });
});
