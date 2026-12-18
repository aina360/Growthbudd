import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("New task: Client or Lead first (2026-12-18)", () => {
  const form = read("src/app/dashboard/tasks/new/page.tsx");

  it("opens with a Client / Lead switch above the picker", () => {
    expect(form).toContain('aria-label="This task is for"');
    expect(form.indexOf('aria-label="This task is for"')).toBeLessThan(form.indexOf("Search clients by name, PAN or phone"));
  });

  it("a lead task is a general task, and the lead is no longer under 'Also link to'", () => {
    expect(form).toContain('generalOnly={forKind === "lead"}');
    expect(form).toContain('if (category !== "general") changeCategory("general")');
    expect(form).not.toContain('label="Lead"');
  });

  it("the type chips can be limited to General", () => {
    const chips = read("src/components/tasks/TaskTypeChips.tsx");
    expect(chips).toContain("generalOnly");
    expect(chips).toContain("disabled={generalOnly");
  });
});

describe("Tasks board: sort and comment edit (2026-12-18)", () => {
  it("the sort control is offered on the board as well as the list", () => {
    const page = read("src/app/dashboard/tasks/page.tsx");
    expect(page).not.toMatch(/sort=\{\s*!isKanban/);
    expect(page).toContain("Overdue first, then due date");
  });

  it("a comment's Edit button is always in view for its author", () => {
    const src = read("src/app/dashboard/tasks/TaskComments.tsx");
    expect(src).not.toContain("opacity-0 group-hover:opacity-100");
    expect(src).toContain('aria-label="Edit comment"');
  });
});
