import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The image build must not depend on Google Fonts: a network hiccup in `next/font/google`
 * failed deploy runs 606, 636 and 696. Both faces are files in src/fonts, loaded with
 * `next/font/local`.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e)) out.push(p);
  }
  return out;
}

describe("fonts are self-hosted", () => {
  it("nothing under src imports next/font/google", () => {
    const offenders = walk("src").filter((f) => /next\/font\/google/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("the font files the app loads exist", () => {
    for (const f of ["inter-latin-wght-normal.woff2", "plus-jakarta-sans-latin-wght-normal.woff2"]) {
      expect(existsSync(join("src/fonts", f)), f).toBe(true);
    }
    expect(readFileSync("src/app/layout.tsx", "utf8")).toContain("inter-latin-wght-normal.woff2");
    expect(readFileSync("src/lib/landing/font.ts", "utf8")).toContain("plus-jakarta-sans-latin-wght-normal.woff2");
  });
});
