import { describe, expect, it } from "vitest";
import { applyRequestEdit } from "@/lib/tasks/request-edit";

describe("applyRequestEdit", () => {
  it("corrects a picked scheme on a stored row and keeps the rest", () => {
    const meta = { checklist: [], boValue: 5000, request: { rows: [{ schemeName: "Mahindra Manulife Multi Cap - IDCW", schemeCode: "1", amount: 5000, folio: "F1" }] } };
    const r = applyRequestEdit(meta, { rows: [{ schemeName: "Mahindra Manulife Multi Cap - Growth", schemeCode: "2", folio: "F1" }] });
    expect("meta" in r).toBe(true);
    const m = (r as any).meta;
    expect(m.request.rows[0]).toEqual({ schemeName: "Mahindra Manulife Multi Cap - Growth", schemeCode: "2", amount: 5000, folio: "F1" });
    expect(m.checklist).toEqual([]);
  });

  it("edits request-table lines and re-totals the value", () => {
    const meta = { request: { lines: [{ investorId: "a", requestKey: "sip", schemeName: "X", amount: 1000 }, { investorId: "a", requestKey: "sip", schemeName: "Y", amount: 2000 }] } };
    const r = applyRequestEdit(meta, { rows: [{ amount: 1500 }, { amount: 2500 }] }) as any;
    expect(r.meta.request.lines.map((l: any) => l.amount)).toEqual([1500, 2500]);
    expect(r.meta.request.lines[0].requestKey).toBe("sip");
    expect(r.meta.boValue).toBe(4000);
  });

  it("drops the old code when the scheme is free-typed", () => {
    const r = applyRequestEdit({ request: { rows: [{ schemeName: "A", schemeCode: "9" }] } }, { rows: [{ schemeName: "B" }] }) as any;
    expect(r.meta.request.rows[0]).toEqual({ schemeName: "B" });
  });

  it("refuses a different number of rows or a task with none", () => {
    expect("error" in applyRequestEdit({ request: { rows: [{ schemeName: "A" }] } }, { rows: [{}, {}] })).toBe(true);
    expect("error" in applyRequestEdit({}, { rows: [{}] })).toBe(true);
    expect("error" in applyRequestEdit({ request: { rows: [{ schemeName: "A" }] } }, { rows: [{ schemeName: "" }] })).toBe(true);
  });
});
