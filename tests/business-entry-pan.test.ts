import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { FEATURE_FLAGS } from "@/config/feature-flags";
import { ENTRY_PAN_FLAG } from "@/lib/business/entry-pan";
import { ownPan } from "@/lib/investors/pan-display";
import type { SessionUser } from "@/lib/auth/session";

const license = { featureFlags: {} as Record<string, boolean>, allowedFields: null as unknown };
vi.mock("@/lib/auth/license", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/license")>()),
  loadTenantLicense: async () => license,
}));

describe("business entry: the client's PAN (flag businessEntryPan, Akshar Invest)", () => {
  let run: typeof import("@/lib/export/run");
  let mod: import("@/lib/export/types").ExportModule;
  const session = { userId: "u", tenantId: "t", roles: ["owner"], email: "", name: "" } as SessionUser;
  beforeAll(async () => {
    run = await import("@/lib/export/run");
    mod = (await import("@/lib/export/modules/business")).businessEntriesExport;
  }, 120_000);

  const offered = async () => (await run.exportableColumns(session, mod)).map((c) => c.key);

  it("is a switch a platform admin can set", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === ENTRY_PAN_FLAG)).toBe(true);
  });

  it("is offered in the export only to a firm with the switch on", async () => {
    license.featureFlags = {};
    expect(await offered()).not.toContain("pan");
    expect(await offered()).toContain("client");
    license.featureFlags = { [ENTRY_PAN_FLAG]: true };
    expect(await offered()).toContain("pan");
  });

  it("is personal data, blanked for a client the viewer cannot see, and not ticked by default", () => {
    const col = mod.columns.find((c) => c.key === "pan")!;
    expect(col).toMatchObject({ label: "PAN Card", pii: "pan", mask: "client", flag: ENTRY_PAN_FLAG });
    expect(col.default).toBeFalsy();
  });

  it("is switched on by migration for ARN-110756 alone", () => {
    const m = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0422_business_entry_pan_akshar.sql"), "utf8");
    expect(m).toContain("= '110756'");
    expect(m).toContain(`"${ENTRY_PAN_FLAG}": true`);
    expect(m).toContain("app.is_platform_admin");
    expect(m).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  });
});

describe("business entry: a typed PAN", () => {
  it("forgives case and spaces, reads a blank as none, and refuses a typo", async () => {
    const { entryPanInput } = await import("@/lib/business/entry-input");
    expect(entryPanInput.parse(" abcde 1234f ")).toBe("ABCDE1234F");
    expect(entryPanInput.parse("")).toBeNull();
    expect(entryPanInput.parse(null)).toBeNull();
    expect(entryPanInput.parse(undefined)).toBeUndefined();
    expect(entryPanInput.safeParse("ABCDE12345").success).toBe(false);
    expect(entryPanInput.safeParse("MINOR:ABCDE1234F").success).toBe(false);
  });

  it("is stored only where it differs from the client's own", async () => {
    const { entryPanToStore } = await import("@/lib/business/entry-pan-server");
    const tx = (pan: string | null) => ({ select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ pan }] }) }) }) }) as any;
    expect(await entryPanToStore(tx("ABCDE1234F"), "t", "c", "ABCDE1234F")).toBeNull();
    expect(await entryPanToStore(tx("ABCDE1234F"), "t", "c", "PQRST6789K")).toBe("PQRST6789K");
    expect(await entryPanToStore(tx(null), "t", "c", "PQRST6789K")).toBe("PQRST6789K");
    // A guardian's PAN is not the minor's own, so a typed one is kept.
    expect(await entryPanToStore(tx("MINOR:ABCDE1234F:CHILD"), "t", "c", "ABCDE1234F")).toBe("ABCDE1234F");
    expect(await entryPanToStore(tx(null), "t", null, "PQRST6789K")).toBe("PQRST6789K");
    expect(await entryPanToStore(tx("ABCDE1234F"), "t", "c", null)).toBeNull();
  });

  it("has its column", () => {
    const m = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0423_business_entry_pan_typed.sql"), "utf8");
    expect(m).toContain("ADD COLUMN IF NOT EXISTS pan text");
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("ownPanSql reads a stored value as ownPan does", () => {
  it("shows a client's own PAN and never an import key or a guardian's", async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    const { withSystem } = await import("@/db/client");
    const { ownPanSql } = await import("@/lib/business/entry-pan-server");
    const values = ["ABCDE1234F", " abcde1234f ", "MINOR:ABCDE1234F", "MINOR:ABCDE1234F:CHILD", "NOPAN:9000000001", "XYZ", ""];
    await withSystem(async (tx) => {
      for (const v of values) {
        const r = await tx.execute(sql`SELECT ${ownPanSql(sql`${v}::text`)} AS pan`);
        expect((r.rows[0] as { pan: string | null }).pan, v).toBe(ownPan(v));
      }
    });
  });
});
