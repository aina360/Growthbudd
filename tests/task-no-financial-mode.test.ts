/**
 * No Mode on Financial task rows (Shah Financial Services, 2026-12-28): a
 * per-firm switch; migration 0427 is for that firm only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS, sanitizeFeatureFlagOverride } from "@/config/feature-flags";
import { emptyLine, lineValuesOf, tableLinesOf } from "@/lib/tasks/line-values";
import { NO_FINANCIAL_MODE_FLAG, asksMode } from "@/lib/tasks/request-lines";
import { REQUEST_TYPE_BY_KEY } from "@/lib/tasks/request-types";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const on = { noFinancialMode: true };

describe("no mode on Financial rows", () => {
  it("asks no mode on any Financial request, and leaves the others alone", () => {
    for (const r of Object.values(REQUEST_TYPE_BY_KEY).filter((r) => r.category === "financial")) {
      expect(asksMode(r, on), r.key).toBe(false);
    }
    expect(asksMode(REQUEST_TYPE_BY_KEY.kyc_renewal, on)).toBe(true);
    expect(asksMode(REQUEST_TYPE_BY_KEY.redemption)).toBe(true);
  });

  it("still asks a redemption's route where the firm uses Online / Offline for it", () => {
    expect(asksMode(REQUEST_TYPE_BY_KEY.redemption, { ...on, redemptionRoute: true })).toBe(true);
    expect(asksMode(REQUEST_TYPE_BY_KEY.switch, { ...on, redemptionRoute: true })).toBe(false);
  });

  // The mobile test compares the copy byte for byte; a mobile-only fix does not
  // start a deploy, so a drift is caught here, before the push.
  it("is copied to the mobile app exactly, and drawn with it", () => {
    const text = (p: string) => read(p).replace(/\r\n/g, "\n");
    const copy = text("mobile/src/features/tasks/request-lines.ts");
    expect(copy.slice(copy.indexOf("*/") + 2).replace(/^\n\n?/, "")).toBe(text("src/lib/tasks/request-lines.ts"));
    expect(text("mobile/src/features/tasks/RequestLinesEditor.tsx")).toContain("asksMode(req, { noFinancialMode, redemptionRoute })");
    expect(text("mobile/src/features/tasks/NewTaskScreen.tsx")).toContain("noFinancialMode={noFinancialMode}");
  });

  it("keeps a mode already saved when the task's requests are edited", () => {
    const row = lineValuesOf({ ...emptyLine("c1", "redemption"), investorName: "A", schemeName: "X Fund", amount: 5000, mode: "offline" } as never);
    const out = tableLinesOf([row], { clientId: "c1", clientName: "A", members: [] });
    expect("lines" in out && out.lines[0].mode).toBe("offline");
  });

  it("is switched on by migration 0427 for ARN-173086 only", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === NO_FINANCIAL_MODE_FLAG && f.type === "boolean")).toBe(true);
    expect(sanitizeFeatureFlagOverride({ [NO_FINANCIAL_MODE_FLAG]: true })).toEqual({ [NO_FINANCIAL_MODE_FLAG]: true });
    const sql = read("drizzle/migrations/0427_shah_no_financial_mode.sql");
    expect(sql).toContain("= '173086'");
    expect(sql).toContain('"taskNoFinancialMode": true');
    expect(sql.match(/= '\d{6}'/g)).toHaveLength(1);
  });
});
