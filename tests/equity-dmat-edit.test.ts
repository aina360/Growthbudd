import { describe, expect, it } from "vitest";
import { CLIENT_RM, dmatDraft, dmatPatch, dmatProblem, type DmatRow } from "@/lib/equity/dmat-edit";

const row: DmatRow = { investorId: "c1", clientName: "Client One", rmId: "r1", broker: "IIFL", dmatNumber: "AB01", openedDate: "2026-01-22", closedDate: null, status: "active" };

describe("editing a DMAT account", () => {
  it("sends only what changed, never the client again", () => {
    expect(dmatPatch(row, dmatDraft(row))).toEqual({});
    expect(dmatPatch(row, { ...dmatDraft(row), broker: " Zerodha ", dmatNumber: "" })).toEqual({ broker: "Zerodha", dmatNumber: null });
  });
  it("takes the name and RM from a newly picked client, unless an RM is chosen", () => {
    expect(dmatPatch(row, { ...dmatDraft(row), investorId: "c2", rmId: CLIENT_RM })).toEqual({ investorId: "c2" });
    expect(dmatPatch(row, { ...dmatDraft(row), investorId: "c2", rmId: "r2" })).toEqual({ investorId: "c2", rmId: "r2" });
  });
  it("keeps or changes the typed name when the client link is removed", () => {
    expect(dmatPatch(row, { ...dmatDraft(row), investorId: null })).toEqual({ investorId: null });
    expect(dmatPatch(row, { ...dmatDraft(row), investorId: null, clientName: "Someone Else" })).toEqual({ investorId: null, clientName: "Someone Else" });
  });
  it("clears the closing date when the account is open again", () => {
    const closed = { ...row, status: "closed", closedDate: "2026-06-01" };
    expect(dmatPatch(closed, { ...dmatDraft(closed), status: "active" })).toEqual({ status: "active", closedDate: null });
    expect(dmatPatch(row, { ...dmatDraft(row), status: "closed", closedDate: "2026-07-01" })).toEqual({ status: "closed", closedDate: "2026-07-01" });
  });
  it("says what is missing", () => {
    expect(dmatProblem(dmatDraft(row))).toBeNull();
    expect(dmatProblem({ ...dmatDraft(row), investorId: null, clientName: " " })).toMatch(/client/);
    expect(dmatProblem({ ...dmatDraft(row), openedDate: "" })).toMatch(/opened/);
    expect(dmatProblem({ ...dmatDraft(row), status: "closed" })).toMatch(/closed/);
    expect(dmatProblem({ ...dmatDraft(row), status: "closed", closedDate: "2026-01-01" })).toMatch(/before/);
  });
});
