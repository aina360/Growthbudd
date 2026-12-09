/**
 * Winning a lead (2026-12-08): a minor may have no PAN. Everyone else is still asked for one on the board.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONVERT_CLIENT_TYPES, LEAD_TYPE_KEYS, LEAD_TYPE_LABELS, clientTypeForLead, wonNeedsPan } from "@/lib/leads/conversion";
import { CLIENT_TYPE_KEYS } from "@/lib/investors/client-types";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("lead conversion rules", () => {
  it("only a minor may be won without a PAN", () => {
    expect(wonNeedsPan("minor")).toBe(false);
    for (const t of CONVERT_CLIENT_TYPES.filter((t) => t.value !== "minor")) expect(wonNeedsPan(t.value)).toBe(true);
  });

  it("starts on the lead's own type, so a minor lead opens as Minor", () => {
    expect(clientTypeForLead("minor")).toBe("minor");
    expect(clientTypeForLead("huf")).toBe("huf");
    expect(clientTypeForLead("hni")).toBe("individual");
    expect(clientTypeForLead(null)).toBe("individual");
  });

  it("offers only types the convert API accepts", () => {
    for (const t of CONVERT_CLIENT_TYPES) expect(CLIENT_TYPE_KEYS).toContain(t.value);
  });

  it("Lead type is shown and saved in the lead's details", () => {
    expect(LEAD_TYPE_KEYS).toContain("minor");
    for (const k of LEAD_TYPE_KEYS) expect(LEAD_TYPE_LABELS[k]).toBeTruthy();
    const panel = read("src/components/leads/LeadEditPanel.tsx");
    expect(panel).toContain(`<Row label="Lead type">`);
    expect(panel).toContain("leadType: form.leadType || null");
    expect(read("src/app/api/leads/[id]/route.ts")).toContain("leadType: z.enum(LEAD_TYPE_KEYS).nullable().optional()");
    // the new-lead API accepts the same values
    expect(read("src/app/api/leads/route.ts")).toContain(`z.enum([${LEAD_TYPE_KEYS.map((k) => `"${k}"`).join(", ")}])`);
  });

  it("the board sends the client type, and the API files a minor as a minor", () => {
    expect(read("src/components/leads/LeadsKanban.tsx")).toContain("JSON.stringify({ pan, segmentTag, investorCategory })");
    expect(read("src/app/dashboard/leads/page.tsx")).toContain("leadType: r.lead.leadType");
    const route = read("src/app/api/leads/[id]/convert/route.ts");
    expect(route).toContain("isMinor: true");
    expect(route).toContain("`MINOR:${pan}`");
    expect(route).toContain("guardianPan");
  });
});
