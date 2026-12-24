import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { latestNavDateSql, latestNavSql } from "@/lib/finance/latest-nav";

const TEST_DB = process.env.TEST_DATABASE_URL;
let withSystem: (typeof import("@/db/client"))["withSystem"];

/** Which copy wins: mf_schemes (m) or AMFI's scheme_nav (sn). */
async function pick(m: [number | null, string | null], sn: [number | null, string | null]) {
  return withSystem(async (tx) => {
    const r = await tx.execute(sql`
      SELECT ${latestNavSql}::float8 AS nav, ${latestNavDateSql}::text AS date
        FROM (VALUES (${m[0]}::numeric, ${m[1]}::date)) m(nav, nav_date),
             (VALUES (${sn[0]}::numeric, ${sn[1]}::date)) sn(nav, nav_date)
    `);
    return r.rows[0] as { nav: number | null; date: string | null };
  });
}

describe.skipIf(!TEST_DB)("the NAV a scheme search shows", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
  });

  it("takes AMFI's when the catalogue copy is older", async () => {
    expect(await pick([84.1061, "2026-10-21"], [92.226, "2026-12-23"])).toEqual({ nav: 92.226, date: "2026-12-23" });
  });

  it("takes the catalogue's when AMFI's is older", async () => {
    expect(await pick([95, "2026-12-23"], [92.226, "2026-12-22"])).toEqual({ nav: 95, date: "2026-12-23" });
  });

  it("takes AMFI's on the same date", async () => {
    expect(await pick([1, "2026-12-23"], [2, "2026-12-23"])).toEqual({ nav: 2, date: "2026-12-23" });
  });

  it("takes whichever copy there is", async () => {
    expect(await pick([null, null], [2, "2026-12-23"])).toEqual({ nav: 2, date: "2026-12-23" });
    expect(await pick([1, "2026-10-21"], [null, null])).toEqual({ nav: 1, date: "2026-10-21" });
    expect(await pick([null, null], [null, null])).toEqual({ nav: null, date: null });
  });
});
