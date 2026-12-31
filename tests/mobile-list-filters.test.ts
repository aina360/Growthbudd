import { describe, expect, it } from "vitest";
import { listFilterDefs } from "@/lib/mobile/list-filters";
import { leadFieldFilterConds } from "@/lib/leads/field-filters";

/** Answers the pick-list query with these rows and the field defs with those. */
const fakeTx = (lists: { f: string; v: string; l: string }[], defs: unknown[]) => ({
  execute: async () => ({ rows: lists }),
  select: () => ({ from: () => ({ where: () => ({ orderBy: async () => defs }) }) }),
}) as any;

const owner = { tenantId: "00000000-0000-0000-0000-000000000001", userId: "00000000-0000-0000-0000-000000000002", roles: ["owner"] } as any;

describe("GET /api/mobile/filters — the web lists' filters for the app", () => {
  it("carries the page's own lead filters, the firm's own fields included", async () => {
    const defs = await listFilterDefs(
      fakeTx([{ f: "city", v: "surat", l: "Surat" }], [{ key: "budget", label: "Budget", type: "currency", options: null }]), owner, "leads", null);
    const by = new Map(defs.filter((d) => "key" in d).map((d: any) => [d.key, d]));
    expect(by.get("city")).toMatchObject({ type: "multi", options: [{ value: "surat", label: "Surat" }] });
    expect(by.get("cf_budget")).toMatchObject({ type: "amount_range", label: "Budget" });
    // An empty pick list is left out, as on the page.
    expect(by.has("occupation")).toBe(false);
  });

  it("names every lead filter by a param the lead list reads", async () => {
    const defs = (await listFilterDefs(fakeTx([{ f: "city", v: "surat", l: "Surat" }], []), owner, "leads", null)).filter((d: any) => d.key !== "branch");
    for (const d of defs as any[]) {
      const sp = d.type === "date_range" ? { [`${d.key}_from`]: "2026-12-01" }
        : d.type === "amount_range" ? { [`${d.key}_min`]: "1" }
        : { [d.key]: d.type === "text" ? "9" : d.options[0].value };
      expect(leadFieldFilterConds(sp, []), d.key).toHaveLength(1);
    }
  });

  it("offers the insurance filters only to a firm with insurance leads", async () => {
    const keys = async (lic: unknown) => (await listFilterDefs(fakeTx([], []), owner, "leads", lic as any)).map((d: any) => d.key);
    expect(await keys(null)).not.toContain("ins_product");
    expect(await keys({ featureFlags: { insuranceLeads: true } })).toEqual(expect.arrayContaining(["ins_line", "ins_product", "ins_nature", "company"]));
  });

  it("hides a client filter on a field the firm's plan does not show", async () => {
    const lic = { packageKey: "x", allowedFields: ["investor.name"] } as any;
    const open = await listFilterDefs(fakeTx([], []), owner, "clients", null);
    const shut = await listFilterDefs(fakeTx([], []), owner, "clients", lic);
    expect(open.length).toBeGreaterThan(5);
    expect(shut.length).toBeLessThan(open.length);
  });
});
