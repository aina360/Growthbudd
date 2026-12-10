/**
 * A PAN on a lead (2026-12-10): typed on New lead, shown and edited under Lead details, checked
 * for shape on both sides, and used by Convert when none is typed there.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { panInput, panProblem } from "@/lib/leads/pan-field";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

describe("a lead's PAN", () => {
  it("accepts blank and a real PAN in either case, refuses anything else", () => {
    for (const ok of ["", "  ", "ABCDE1234F", "abcde1234f", " ABCDE1234F "]) expect(panProblem(ok)).toBeNull();
    expect(panProblem(null)).toBeNull();
    for (const bad of ["ABCDE1234", "ABCDE12345", "1BCDE1234F", "ABCDE1234FF", "NOTAPAN"]) expect(panProblem(bad)).not.toBeNull();
  });

  it("the API field enforces the same rule", () => {
    expect(panInput.safeParse(undefined).success).toBe(true);
    expect(panInput.safeParse("").success).toBe(true);
    expect(panInput.safeParse("ABCDE1234F").success).toBe(true);
    expect(panInput.safeParse("ABC").success).toBe(false);
  });

  it("is wired into both lead APIs, both forms and the convert flow", () => {
    expect(read("src/app/api/leads/route.ts")).toContain("pan: panInput,");
    expect(read("src/app/api/leads/[id]/route.ts")).toContain("pan: panInput,");
    const form = read("src/app/dashboard/leads/new/page.tsx");
    expect(form).toContain("pan: form.pan.trim()");
    expect(form).toContain("panProblem(form.pan)");
    const panel = read("src/components/leads/LeadEditPanel.tsx");
    expect(panel).toContain('<Row label="PAN">');
    expect(panel).toContain("pan: form.pan.trim().toUpperCase()");
    expect(read("src/app/api/leads/[id]/convert/route.ts")).toContain("normalizePan(lead.pan)");
    expect(read("src/app/dashboard/leads/[id]/page.tsx")).toContain("leadPan={l.pan ?? null}");
    expect(read("src/components/leads/LeadActions.tsx")).toContain('useState(leadPan ?? "")');
  });
});
