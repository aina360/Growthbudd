import { describe, it, expect } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { BUSINESS_TYPES, getBusinessSummary } from "@/lib/business/report";

describe("Business Dashboard: money that left is not business", () => {
  it("counts every line type except redemption, SWP and SIP stop", () => {
    expect([...BUSINESS_TYPES].sort()).toEqual(["additional_purchase", "lumpsum", "other", "sip", "sip_topup", "stp", "switch"]);
  });

  it("leaves them out of every figure but the by-type breakdown", async () => {
    const dialect = new PgDialect();
    const seen: string[] = [];
    const tx = {
      execute: async (q: SQL) => {
        seen.push(dialect.sqlToQuery(q).sql);
        return { rows: [{}] };
      },
    };
    await getBusinessSummary(tx, "t", { fromISO: "2026-04-01", toISO: "2026-12-22" });
    expect(seen).toHaveLength(6);
    const all = seen.filter((s) => !s.includes("NOT IN"));
    expect(all).toHaveLength(1);
    expect(all[0]).toContain("l.txn_type AS key");
  });
});
