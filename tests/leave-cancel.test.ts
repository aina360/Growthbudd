/**
 * Cancelling a leave (2026-12-01): the person on leave can cancel an approved
 * leave until the day it starts; after that only an owner or branch head can.
 * The list and the API share this one rule.
 */
import { describe, expect, it } from "vitest";
import { leaveCancelCheck } from "@/lib/leave/cancel";

const today = "2026-12-01";
const me = { userId: "me", isManager: false };
const boss = { userId: "boss", isManager: true };
const stranger = { userId: "other", isManager: false };
const leave = (status: string, fromDate: string) => ({ status, fromDate, employeeUserId: "me" });

describe("cancelling a leave", () => {
  it("lets the person on leave cancel an approved leave that has not started", () => {
    expect(leaveCancelCheck(leave("approved", "2026-12-10"), me, today)).toEqual({ ok: true });
    expect(leaveCancelCheck(leave("approved", today), me, today)).toEqual({ ok: true });
  });

  it("leaves a started leave to an owner or branch head", () => {
    expect(leaveCancelCheck(leave("approved", "2026-11-30"), me, today)).toMatchObject({ ok: false, status: 400 });
    expect(leaveCancelCheck(leave("approved", "2026-11-30"), boss, today)).toEqual({ ok: true });
  });

  it("still lets a pending request be withdrawn at any time", () => {
    expect(leaveCancelCheck(leave("requested", "2026-11-01"), me, today)).toEqual({ ok: true });
  });

  it("refuses somebody else's leave", () => {
    for (const status of ["requested", "approved"]) {
      expect(leaveCancelCheck(leave(status, "2026-12-10"), stranger, today)).toMatchObject({ ok: false, status: 403 });
    }
  });

  it("refuses a request that is already closed", () => {
    for (const status of ["rejected", "cancelled"]) {
      for (const who of [me, boss]) {
        expect(leaveCancelCheck(leave(status, "2026-12-10"), who, today)).toEqual({ ok: false, status: 400, reason: `Request is already ${status}.` });
      }
    }
  });

  it("reads a date that carries a time", () => {
    expect(leaveCancelCheck(leave("approved", "2026-12-01T00:00:00.000Z"), me, today)).toEqual({ ok: true });
  });
});
