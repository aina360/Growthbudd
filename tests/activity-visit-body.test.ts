import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Log a call → Visit saved "invalid body": storedCall() gives a visit
 * `direction: null` and the form sends it, but POST /api/activities took only
 * `.optional()` (absent), so every visit was refused. The edit route already
 * took null. This pins that the create route does too.
 */
describe("POST /api/activities body", () => {
  const src = readFileSync("src/app/api/activities/route.ts", "utf8");
  it("accepts a null direction and status (a visit has no direction)", () => {
    expect(src).toMatch(/direction:\s*z\.enum\(ACTIVITY_DIRECTIONS\)\.nullable\(\)\.optional\(\)/);
    expect(src).toMatch(/status:\s*z\.enum\(ACTIVITY_STATUSES\)\.nullable\(\)\.optional\(\)/);
  });
});
