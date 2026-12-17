import { describe, expect, it } from "vitest";
import { callTypeOf, storedCall, zohoCallResult, type CallType } from "@/lib/activities/call-fields";

describe("call fields", () => {
  it("round-trips every call type through how it is stored", () => {
    for (const t of ["outgoing", "incoming", "missed", "visit"] as CallType[]) {
      const s = storedCall(t, null);
      expect(callTypeOf({ kind: s.kind, direction: s.direction, status: s.status })).toBe(t);
    }
  });
  it("a missed call is an unanswered incoming call", () => {
    expect(storedCall("missed", "answered")).toEqual({ kind: "call", direction: "inbound", status: "no_answer" });
  });
  it("an outgoing call keeps its outcome", () => {
    expect(storedCall("outgoing", "busy").status).toBe("busy");
    expect(callTypeOf({ kind: "call", direction: "outbound", status: "no_answer" })).toBe("outgoing");
  });
  it("Zoho gets the client's response, else whether it connected", () => {
    expect(zohoCallResult({ status: "answered", result: "interested" })).toBe("Interested");
    expect(zohoCallResult({ status: "busy", result: null })).toBe("Busy");
    expect(zohoCallResult({ status: null, result: null })).toBeNull();
  });
});
