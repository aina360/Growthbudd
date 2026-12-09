/** Every normaliser turns any server reply (or an older saved copy) into a
 *  shape screens can read without guarding — never a throw. */
jest.mock("../client", () => ({ api: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), put: jest.fn() }, ApiError: class extends Error {} }));
jest.mock("../../lib/download", () => ({ downloadAndShare: jest.fn() }));
jest.mock("../../theme/brand", () => ({ useBrand: { getState: () => ({ setBrand: jest.fn() }) }, brandDiffersFromBoot: () => false }));
jest.mock("../../theme/reload", () => ({ reloadApp: jest.fn() }));
jest.mock("../../state/session", () => ({ consumeFreshSignIn: () => false }));

import { normalizeMe } from "../me";
import { normalizeHome, normalizeMyDay, normalizePerformance } from "../../features/dashboard/api";
import { normalizePortfolioIntel } from "../../features/business/api";
import { normalizeAttendanceRow, totalMinutes, durationLabel } from "../../features/attendance/api";
import { normalizeMyPay, normalizePayslip, normalizeClaims, normalizeDeclaration } from "../../features/my-pay/api";
import { normalizeCatalog } from "../../features/academy/api";
import { normalizeProfile } from "../../features/settings/api";

const JUNK = [null, undefined, "", "<html>", 42, [], {}, { user: null, kpis: "x", tracks: [null, 1], payslips: {}, claims: [{}], meetings: [{ id: 1 }] }];

describe.each([
  ["me", normalizeMe], ["home", normalizeHome], ["my-day", normalizeMyDay], ["performance", normalizePerformance],
  ["portfolio", normalizePortfolioIntel], ["my-pay", normalizeMyPay], ["payslip", normalizePayslip], ["claims", normalizeClaims],
  ["declaration", normalizeDeclaration], ["academy", normalizeCatalog], ["profile", normalizeProfile],
] as const)("%s", (_name, fn) => {
  it.each(JUNK.map((j) => [j]))("survives %p", (j) => {
    expect(() => (fn as (x: unknown) => unknown)(j)).not.toThrow();
  });
});

describe("shapes", () => {
  it("me always has user, capabilities and license", () => {
    const m = normalizeMe({});
    expect(m.user.roles).toEqual([]);
    expect(m.capabilities).toEqual([]);
    expect(m.license.isRestricted).toBe(false);
  });
  it("home keeps an absent KPI null (— not ₹0) and reads numeric strings", () => {
    const h = normalizeHome({ kpis: [{ key: "aum", value: "12500000.00", format: "inr" }, { key: "clients", value: null }], worklist: [{ key: "a", count: "3" }] });
    expect(h.kpis[0].value).toBe(12500000);
    expect(h.kpis[1].value).toBeNull();
    expect(h.worklist[0].count).toBe(3);
  });
  it("my-day drops rows without ids and coerces counts", () => {
    const d = normalizeMyDay({ tasks: [{ id: "t" }, { title: "no id" }], agenda: [{ date: "2026-12-04", meetings: "2" }, { date: null }] });
    expect(d.tasks).toHaveLength(1);
    expect(d.meetings).toEqual([]);
    expect(d.agenda).toEqual([{ date: "2026-12-04", meetings: 2, followups: 0, tasks: 0 }]);
  });
  it("attendance minutes from Postgres strings add, not concatenate", () => {
    const rows = [normalizeAttendanceRow({ id: 1, total_minutes: "60" })!, normalizeAttendanceRow({ id: 2, total_minutes: "30" })!];
    expect(totalMinutes(rows)).toBe(90);
    expect(durationLabel(rows[0])).toBe("1h 0m");
    expect(normalizeAttendanceRow({ total_minutes: 5 })).toBeNull();
  });
  it("portfolio slices are finite and clamped", () => {
    const p = normalizePortfolioIntel({ byClass: [{ label: "Equity", pct: "NaN" }, { pct: 250 }] });
    expect(p.byClass.map((s) => s.pct)).toEqual([0, 100]);
  });
});
