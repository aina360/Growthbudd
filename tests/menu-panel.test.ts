import { describe, expect, it } from "vitest";
import { panelShift } from "@/components/dashboards/system/MenuPanel";

describe("panelShift — a filter menu stays inside the content area", () => {
  const area = { left: 303, right: 1200 };
  it("stays under its button when it fits", () => {
    expect(panelShift({ left: 332, right: 620 }, area)).toBe(0);
  });
  it("slides left just enough at the right edge", () => {
    expect(panelShift({ left: 1100, right: 1420 }, area)).toBe(-228);
  });
  it("never goes under the sidebar, even when it is too wide for the area", () => {
    expect(panelShift({ left: 320, right: 720 }, { left: 303, right: 600 })).toBe(-9);
  });
});
