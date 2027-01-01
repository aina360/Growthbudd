/**
 * Task request types (lib/tasks/request-types.ts) must agree with the
 * dashboards that classify tasks. The New task form used to save "financial",
 * which no dashboard counted as financial — these tests stop that drift.
 */
import { describe, expect, it } from "vitest";
import { TXN_FREQUENCIES, TXN_TYPES } from "@/db/schema/business_entries";
import {
  FINANCIAL_REQUEST_KEYS,
  FREQUENCIES,
  OWN_SERVICE_KEYS,
  REQUEST_TYPES,
  REQUEST_TYPE_BY_KEY,
  fieldLabel,
  categoryOfType,
  requestTypesFor,
} from "@/lib/tasks/request-types";
import { FINANCIAL_TASK_TYPES } from "@/lib/dashboard/my/window";
import { taskTypeForLines } from "@/lib/tasks/request-lines";
import { OPS_TYPES } from "@/lib/dashboard/ops/window";
import { REQUEST_FOR, requestFor } from "@/lib/integrations/zoho/writeback/maps";

describe("task request types", () => {
  it("ends every MF request, financial or not, with an RTA data check sub-task", () => {
    for (const r of REQUEST_TYPES.filter((x) => x.category !== "insurance" && x.category !== "equity")) {
      expect(r.checklist[r.checklist.length - 1], r.key).toBe("RTA data check");
      expect(r.checklist.filter((c) => c === "RTA data check"), r.key).toHaveLength(1);
    }
  });

  it("has unique keys", () => {
    const keys = REQUEST_TYPES.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("counts every financial request — and the old bare 'financial' — as financial on the dashboards", () => {
    const fin = new Set<string>(FINANCIAL_TASK_TYPES);
    for (const k of FINANCIAL_REQUEST_KEYS) expect(fin.has(k), k).toBe(true);
  });

  it("never counts a non-financial request as financial", () => {
    const fin = new Set<string>(FINANCIAL_TASK_TYPES);
    for (const r of requestTypesFor("non_financial")) expect(fin.has(r.key), r.key).toBe(false);
  });

  it("treats every request as operations work on the Operations Dashboard", () => {
    const ops = new Set<string>(OPS_TYPES);
    for (const r of REQUEST_TYPES) expect(ops.has(r.key), r.key).toBe(true);
  });

  it("keeps insurance requests off the registrar check and off the financial count", () => {
    const fin = new Set<string>(FINANCIAL_TASK_TYPES);
    const ins = requestTypesFor("insurance");
    expect(ins.length).toBeGreaterThan(8);
    for (const r of ins) {
      expect(r.checklist, r.key).not.toContain("RTA data check");
      expect(fin.has(r.key), r.key).toBe(false);
      expect(categoryOfType(r.key)).toBe("insurance");
      if (r.fields.includes("folio")) expect(fieldLabel("folio", r), r.key).toBe("Policy number");
    }
    expect(fieldLabel("folio", REQUEST_TYPE_BY_KEY.nominee_update)).toBe("Folio number");
    expect(fieldLabel("amount", REQUEST_TYPE_BY_KEY.ins_renewal)).toBe("Renewal premium (₹)");
  });

  it("maps stored types to their category", () => {
    expect(categoryOfType("redemption")).toBe("financial");
    expect(categoryOfType("financial")).toBe("financial");
    expect(categoryOfType("nominee_update")).toBe("non_financial");
    expect(categoryOfType("non_financial")).toBe("non_financial");
    expect(categoryOfType("follow_up")).toBe("general");
    expect(categoryOfType(null)).toBe("general");
  });

  it("asks every financial request for an amount — per scheme row, or once for a mandate", () => {
    for (const r of requestTypesFor("financial")) {
      if (!r.fields.length && !r.rowFields.length) continue; // e.g. nothing to capture
      expect([...r.fields, ...r.rowFields], r.key).toContain("amount");
    }
    expect(REQUEST_TYPE_BY_KEY.switch.rowFields).toEqual(expect.arrayContaining(["fromScheme", "scheme"]));
  });

  it("books Business entries only with valid transaction types, from scheme rows", () => {
    const txn = new Set<string>(TXN_TYPES);
    for (const r of REQUEST_TYPES.filter((x) => x.business)) {
      expect(txn.has(r.business!.txnType), r.key).toBe(true);
      expect(r.rowFields, r.key).toContain("scheme");
      expect(r.category, r.key).toBe("financial");
    }
    // Mandates and rejection follow-ups are not booked business.
    expect(REQUEST_TYPE_BY_KEY.mandate_create.business).toBeUndefined();
    expect(REQUEST_TYPE_BY_KEY.sip_rejection_followup.business).toBeUndefined();
  });

  it("offers only frequencies a Business entry line accepts", () => {
    const allowed = new Set<string>(TXN_FREQUENCIES);
    for (const [k] of FREQUENCIES) expect(allowed.has(k), k).toBe(true);
  });
});

describe("a firm's own non-financial list (ownServiceList)", () => {
  const own = requestTypesFor("non_financial", false, true);

  it("is the 43 requests on the firm's sheet and Collect document, each once", () => {
    expect(own).toHaveLength(44);
    expect(new Set(own.map((r) => r.label)).size).toBe(44);
    expect(own.every((r) => r.category === "non_financial")).toBe(true);
    for (const r of REQUEST_TYPES.filter((x) => x.own && x.category === "non_financial")) expect(OWN_SERVICE_KEYS, r.key).toContain(r.key);
  });

  it("is offered to no other firm and leaves the other categories alone", () => {
    for (const more of [false, true]) expect(requestTypesFor("non_financial", more).some((r) => r.own)).toBe(false);
    expect(requestTypesFor("financial", false, true)).toEqual(requestTypesFor("financial"));
  });

  it("goes to Zoho as one of the firm's Request For values, for every request but Collect document", () => {
    for (const r of own.filter((x) => x.key !== "collect_document")) {
      const sent = requestFor({ type: r.key, title: "x", meta: { request: { lines: [{ requestKey: r.key }] } } } as never);
      expect(REQUEST_FOR, r.key).toContain(sent);
    }
  });
});

describe("the Equity Team's requests (equityTasks)", () => {
  const eq = requestTypesFor("equity");

  it("is the firm's 35, in its order, each once", () => {
    expect(eq).toHaveLength(35);
    expect(new Set(eq.map((r) => r.label)).size).toBe(35);
    expect(eq.slice(0, 6).map((r) => r.label)).toEqual([
      "Account Transfer Cum Closure Request", "Address Change", "Authorisation to Place Instructions (API)",
      "Bank Details Change & Add", "Broker Code Change", "BSDA",
    ]);
    expect(eq.at(-1)?.label).toBe("Unlisted Share Product");
  });

  it("is its own type of task, alone or several together", () => {
    for (const r of eq) expect(categoryOfType(r.key), r.key).toBe("equity");
    const two = taskTypeForLines([{ requestKey: "eq_ipo" }, { requestKey: "eq_bsda" }]);
    expect(two).toBe("multi_equity");
    expect(categoryOfType(two)).toBe("equity");
    expect(taskTypeForLines([{ requestKey: "eq_ipo" }])).toBe("eq_ipo");
  });

  it("is in no other firm's lists", () => {
    for (const c of ["financial", "non_financial", "insurance"] as const) {
      for (const own of [false, true]) expect(requestTypesFor(c, true, own, own).some((r) => r.category === "equity"), c).toBe(false);
    }
  });

  it("goes to Zoho under the same Request For", () => {
    for (const r of eq) {
      expect(requestFor({ type: r.key, title: "x", meta: { request: { lines: [{ requestKey: r.key }] } } } as never), r.key).toBe(r.label);
    }
  });
});

describe("a firm's own financial requests (extraFinancialRequests)", () => {
  const extra = requestTypesFor("financial", false, false, true).filter((r) => r.own);

  it("adds the ten, after the usual list", () => {
    expect(extra.map((r) => r.label)).toEqual([
      "Equity Purchase", "Liquid Purchase", "Liquid to Equity Purchase", "SIP Rejection Purchase", "Daily SIP",
      "SIP Pause", "Equity Redemption", "Liquid Redemption", "SIF", "SIF Redemption",
    ]);
    const usual = requestTypesFor("financial").map((r) => r.key);
    expect(requestTypesFor("financial", false, true, true).map((r) => r.key)).toEqual([...usual, ...extra.map((r) => r.key)]);
  });

  it("is offered to no other firm", () => {
    for (const c of ["financial", "non_financial", "insurance"] as const) {
      expect(requestTypesFor(c).some((r) => r.own), c).toBe(false);
    }
    expect(requestTypesFor("non_financial", false, false, true)).toEqual(requestTypesFor("non_financial"));
  });

  it("books each one, asks an amount, and goes to Zoho as one of the firm's Request For values", () => {
    for (const r of extra) {
      expect(r.business, r.key).toBeDefined();
      expect(r.rowFields, r.key).toContain("amount");
      // Equity / Liquid purchases are named from the scheme picked, so give one.
      const line = { requestKey: r.key, schemeName: "x" };
      expect(REQUEST_FOR, r.key).toContain(requestFor({ type: r.key, title: "x", meta: { request: { lines: [line] } } } as never));
    }
  });
});
