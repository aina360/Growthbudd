import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROW_CHOICES, parseRows, rowChoices, rowsCookieName } from "../src/lib/list-rows/core";

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });

describe("records per page", () => {
  it("offers the usual sizes, and a list's own default beside them", () => {
    expect(rowChoices(50)).toEqual(ROW_CHOICES);
    expect(rowChoices(25)).toEqual([10, 20, 25, 30, 40, 50, 100]);
  });

  it("only ever uses a size the menu offers", () => {
    expect(parseRows("100", 50)).toBe(100);
    expect(parseRows("25", 25)).toBe(25);
    for (const bad of [undefined, null, "", "0", "-10", "7", "100000", "25", "abc"]) expect(parseRows(bad, 50)).toBe(50);
  });

  // The pager saves the choice under one key; the page must read that same key, with the same default.
  it("every list that offers the choice also reads it", () => {
    const source = files("src").map((f) => readFileSync(f, "utf8")).join("\n");
    const offered = new Set([...source.matchAll(/(?:rows=\{\{ list:|<RowsPerPage list=|MEETING_ROWS = \{ list:) ?"([a-z-]+)"/g)].map((m) => m[1]!));
    const read = new Set([...source.matchAll(/rowsPerPage\("([a-z-]+)"/g)].map((m) => m[1]!));
    expect(offered.size).toBeGreaterThan(25);
    expect([...offered].sort()).toEqual([...read].sort());
    expect(rowsCookieName("clients")).toBe("aina_rows_clients");
  });
});
