/**
 * Client profile card → the whole address (Shah Financial Services, 2026-12-21):
 * a per-firm switch; migration 0392 is for that firm only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS, sanitizeFeatureFlagOverride } from "@/config/feature-flags";
import { CLIENT_FULL_ADDRESS_FLAG, profilePlace } from "@/lib/investors/full-address";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

describe("profile card address", () => {
  const addr = { line1: "12 Station Road", line2: "Near Bus Stand", city: "Anand", state: "Gujarat", pincode: "388001", country: "India" };

  it("is City, State for a firm without the switch", () => {
    expect(profilePlace(addr, false)).toBe("Anand, Gujarat");
  });
  it("is the whole address with the switch, in reading order", () => {
    expect(profilePlace(addr, true)).toBe("12 Station Road, Near Bus Stand, Anand, Gujarat, 388001, India");
  });
  it("skips blanks and never prints a repeated part twice", () => {
    expect(profilePlace({ line1: " ", city: "Anand", state: "Gujarat", pincode: "", country: "Anand" }, true)).toBe("Anand, Gujarat");
  });
  it("is empty for no address", () => {
    expect(profilePlace(null, true)).toBe("");
    expect(profilePlace(undefined, false)).toBe("");
    expect(profilePlace({}, true)).toBe("");
  });
  it("is a boolean flag a super admin can set for one firm", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === CLIENT_FULL_ADDRESS_FLAG && f.type === "boolean")).toBe(true);
    expect(sanitizeFeatureFlagOverride({ [CLIENT_FULL_ADDRESS_FLAG]: true })).toEqual({ [CLIENT_FULL_ADDRESS_FLAG]: true });
  });
  it("is read by the client page from the licence flags", () => {
    const page = read("src/app/dashboard/investors/[id]/page.tsx");
    expect(page).toContain("license.featureFlags?.[CLIENT_FULL_ADDRESS_FLAG] === true");
    expect(page).toContain("profilePlace(inv.address");
  });
  it("is switched on by migration 0392 for ARN-173086 only", () => {
    const sql = read("drizzle/migrations/0392_shah_client_profile_full_address.sql");
    expect(sql).toContain("= '173086'");
    expect(sql).toContain('"clientProfileFullAddress": true');
    expect(sql.match(/= '\d{6}'/g)).toHaveLength(1);
  });
});
