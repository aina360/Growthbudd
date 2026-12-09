/**
 * Scheme names must be readable in full (2026-11-26): in the picker's list, in the box after a pick,
 * and on the New task form, where the scheme column is the wide one.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("scheme picker shows full names", () => {
  const picker = read("src/components/mf/SchemeAutocomplete.tsx");

  it("wraps names in the list instead of cutting them", () => {
    expect(picker).toContain('<span className="min-w-0 break-words">{s.schemeName}</span>');
    expect(picker).not.toContain("truncate");
  });

  it("repeats a picked name in full when the box is too narrow for it", () => {
    expect(picker).toContain("el.scrollWidth > el.clientWidth");
    expect(picker).toContain("{clipped && !showList && picked && q === picked && (");
  });

  it("keeps the scheme column wide on the task form", () => {
    expect(read("src/components/tasks/RequestTable.tsx")).toContain("style={{ minWidth: 260 }}");
  });
});
