/**
 * The Approvals page decides through each record's own route: the request it
 * builds must be the one that route reads.
 */
import { describe, expect, it } from "vitest";
import { APPROVAL_KINDS, REJECT_REASON, approvalKey, decideRequest, type ApprovalItem } from "@/lib/approvals/kinds";
import { gatedNavKeyForPath, isGatableNav } from "@/config/nav-access";
import { SIDEBAR_REGISTRY } from "@/lib/nav/sidebar-registry";
import { NAV_LABELS } from "@/lib/nav-labels";
import { MENU_HREFS } from "@/lib/nav/short-menu";

const item = (kind: ApprovalItem["kind"], extra: Partial<ApprovalItem> = {}): ApprovalItem => ({
  kind, id: "r1", who: null, title: "T", at: "2026-12-24T05:00:00.000Z", facts: [], ...extra,
});

describe("decideRequest", () => {
  it("sends each kind to its own route, in that route's words", () => {
    expect(decideRequest(item("task"), "reject", " redo ")).toEqual({ url: "/api/tasks/r1", method: "PATCH", body: { approvalAction: "reject", approvalNote: "redo" } });
    expect(decideRequest(item("leave"), "approve")).toEqual({ url: "/api/leave-applications/r1", method: "PATCH", body: { action: "approve", decisionNotes: undefined } });
    expect(decideRequest(item("correction"), "reject", "no")).toMatchObject({ url: "/api/attendance/regularizations/r1", body: { action: "reject", decisionNotes: "no" } });
    expect(decideRequest(item("claim"), "reject", "no bill")).toMatchObject({ url: "/api/payroll/claims/r1", body: { action: "reject", note: "no bill" } });
    expect(decideRequest(item("incentive"), "approve")).toMatchObject({ url: "/api/payroll/incentives/statements/r1", body: { action: "approve" } });
    expect(decideRequest(item("template"), "approve")).toEqual({ url: "/api/templates/r1/approve", method: "POST", body: {} });
    expect(decideRequest(item("template"), "reject", "tone")).toEqual({ url: "/api/templates/r1/reject", method: "POST", body: { reason: "tone" } });
    expect(decideRequest(item("campaign"), "approve").body).toEqual({ approvalStatus: "approved" });
    expect(decideRequest(item("campaign"), "reject").body).toEqual({ approvalStatus: "rejected" });
    expect(decideRequest(item("transaction"), "reject", "wrong folio")).toEqual({ url: "/api/opportunities/r1/transaction-review", method: "POST", body: { decision: "reject", remarks: "wrong folio" } });
  });

  it("verifies one tax proof for the amount shown", () => {
    const proof = item("tax_proof", { proof: { key: "sec80c", amount: 120000 } });
    expect(decideRequest(proof, "approve")).toMatchObject({
      url: "/api/payroll/declarations/r1", method: "PATCH", body: { proofs: { sec80c: { status: "verified", amount: 120000 } } },
    });
    expect(() => decideRequest(item("tax_proof"), "approve")).toThrow();
  });

  it("asks for a reason wherever the route refuses a rejection without one", () => {
    const required = APPROVAL_KINDS.filter((k) => REJECT_REASON[k.key].ask === "required").map((k) => k.key).sort();
    expect(required).toEqual(["claim", "incentive", "template", "transaction"]);
  });
});

describe("approvalKey", () => {
  it("tells the proofs of one declaration apart, and a record sent again from the one decided", () => {
    const a = item("tax_proof", { proof: { key: "sec80c", amount: 1 } });
    expect(approvalKey(a)).not.toBe(approvalKey({ ...a, proof: { key: "rentPaid", amount: 1 } }));
    expect(approvalKey(item("task"))).not.toBe(approvalKey(item("task", { at: "2026-12-25T05:00:00.000Z" })));
  });
});

describe("Approvals in the sidebar", () => {
  it("is in every list that decides whether it shows", () => {
    const href = "/dashboard/approvals";
    expect(isGatableNav(href)).toBe(true);
    expect(gatedNavKeyForPath(href)).toBe(href);
    expect(SIDEBAR_REGISTRY.some((s) => s.href === href && s.group === "Work")).toBe(true);
    expect(NAV_LABELS[href]).toBe("Approvals");
    expect(MENU_HREFS.has(href)).toBe(true);
  });
});
