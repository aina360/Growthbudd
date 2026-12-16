import { describe, it, expect } from "vitest";
import { checkAlignment, type ClientProfile, type SchemeRisk } from "@/lib/proposal/risk-alignment";

const LEVELS: NonNullable<SchemeRisk>[] = ["low", "low_to_moderate", "moderate", "moderately_high", "high", "very_high"];
const verdicts = (profile: ClientProfile) =>
  LEVELS.map((riskRating) => checkAlignment(profile, [{ name: "Fund", riskRating }]).overall);

describe("scheme risk against the client's profile, all six riskometer levels", () => {
  it("never puts a level above an aggressive or very aggressive client", () => {
    expect(verdicts("very_aggressive")).toEqual(["ok", "ok", "ok", "ok", "ok", "ok"]);
    expect(verdicts("aggressive")).toEqual(["ok", "ok", "ok", "ok", "ok", "ok"]);
  });

  it("warns or blocks a moderate or conservative client as before", () => {
    expect(verdicts("moderate")).toEqual(["ok", "ok", "ok", "ok", "ok", "warn"]);
    expect(verdicts("conservative")).toEqual(["ok", "ok", "warn", "warn", "warn", "block"]);
  });
});
