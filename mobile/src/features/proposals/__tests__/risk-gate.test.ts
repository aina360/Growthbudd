/**
 * The send route's risk-profile gate, read ahead of a send (api/proposals/
 * [id]/send): an MF line needs a client-confirmed profile from the last 12
 * months; a minor needs none; other products are not gated.
 */
import { riskGateMessage } from "../shared/risk-gate";

const snap = (status: string, riskExempt = false) => ({ riskExempt, risk: { status } });
const mf = [{ kind: "mf" }];

describe("riskGateMessage", () => {
  it("says nothing without a mutual fund line", () => {
    expect(riskGateMessage([{ kind: "insurance" }, { kind: "pms" }], snap("Not completed"))).toBeNull();
    expect(riskGateMessage([], snap("Not completed"))).toBeNull();
    expect(riskGateMessage(null, snap("Not completed"))).toBeNull();
  });
  it("says nothing before the snapshot is in (the send route still decides)", () => {
    expect(riskGateMessage(mf, undefined)).toBeNull();
  });
  it("lets a confirmed profile through", () => {
    expect(riskGateMessage(mf, snap("Completed"))).toBeNull();
  });
  it("lets a minor through whatever their own profile says", () => {
    expect(riskGateMessage(mf, snap("Not completed", true))).toBeNull();
  });
  it.each([
    ["Provisional", "is only provisional (not confirmed by the client)"],
    ["Due for review", "is more than a year old"],
    ["Not completed", "is not on record"],
  ])("blocks %s, in the server's words", (status, why) => {
    expect(riskGateMessage([{ kind: "insurance" }, { kind: "mf" }], snap(status))).toBe(
      `A mutual fund proposal needs the client's confirmed risk profile, and theirs ${why}.`,
    );
  });
});
