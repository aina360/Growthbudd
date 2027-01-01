import { describe, expect, it } from "vitest";
import { asksFrequency, frequencyOnTypeChange } from "@/lib/business/entry-options";

describe("Frequency on We Care's Business Entry", () => {
  it("is not asked on a plain SIP only", () => {
    expect(asksFrequency(true, "sip", "", "")).toBe(false);
    expect(asksFrequency(true, "sip", "", "monthly")).toBe(false);
    expect(asksFrequency(true, "sip", "Weekly SIP", "weekly")).toBe(true);
    expect(asksFrequency(true, "sip_stop", "", "")).toBe(true);
    expect(asksFrequency(false, "sip", "", "")).toBe(true);
    // An entry already saved as quarterly can still be seen and changed.
    expect(asksFrequency(true, "sip", "", "quarterly")).toBe(true);
  });

  it("follows the Type picked", () => {
    expect(frequencyOnTypeChange(true, "Weekly SIP", "sip", "Daily SIP")).toBe("daily");
    expect(frequencyOnTypeChange(true, "Daily SIP", "sip", "Weekly SIP")).toBe("weekly");
    expect(frequencyOnTypeChange(true, "Weekly SIP", "sip", "")).toBe("");
    expect(frequencyOnTypeChange(true, "", "sip", "")).toBe("");
    expect(frequencyOnTypeChange(false, "", "sip", "")).toBeUndefined();
    expect(frequencyOnTypeChange(true, "", "sip_stop", "")).toBeUndefined();
  });
});
