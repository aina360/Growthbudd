/**
 * "Rendered more hooks than during the previous render" took the lead screen
 * down in production: a hook (useMe) was called inside JSX below the screen's
 * loading / error early returns. eslint-plugin-react-hooks is not installed in
 * the app, so this is a line-level guard over the Leads / Opportunities /
 * Proposals screens: in a component (a top-level `function Capitalised`), no
 * hook may be called after its first `return`.
 */
declare const __dirname: string;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const fs = require("fs");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const path = require("path");

const ROOT: string = path.resolve(__dirname, "../../../..");
const DIRS = [
  "app/(app)/m/leads", "app/(app)/m/opportunities", "app/(app)/m/proposals",
  "src/features/leads", "src/features/opportunities", "src/features/proposals",
];

function files(dir: string): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e: { name: string; isDirectory: () => boolean }) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" ? [] : files(rel);
    return /\.tsx$/.test(e.name) ? [rel] : [];
  });
}

/** Hook calls after a component's first return, as "file:line". */
export function hooksAfterReturn(src: string, file: string): string[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inComponent = false;
  let returned = false;
  lines.forEach((line, i) => {
    if (/^(export\s+)?(default\s+)?function\s+[A-Z]/.test(line)) { inComponent = true; returned = false; return; }
    if (inComponent && line === "}") { inComponent = false; return; }
    if (!inComponent) return;
    // Only the component's own body (two-space indent) — a nested callback's return doesn't count.
    if (/^ {2}(if\s*\(.*\)\s*)?return\b/.test(line)) { returned = true; }
    if (returned && /(^|[^\w.])use[A-Z]\w*\(/.test(line)) out.push(`${file}:${i + 1}`);
  });
  return out;
}

describe("hooks are called before any early return", () => {
  const all = DIRS.flatMap(files);
  it("finds the screens", () => expect(all.length).toBeGreaterThan(10));
  it("the guard catches the old lead-screen bug", () => {
    const bad = "export default function X() {\n  const a = useA();\n  if (!a) return null;\n  return <B ok={useMe().data} />;\n}\n";
    expect(hooksAfterReturn(bad, "x.tsx")).toEqual(["x.tsx:4"]);
  });
  it.each(all)("%s", (file) => {
    expect(hooksAfterReturn(fs.readFileSync(path.join(ROOT, file), "utf8"), file)).toEqual([]);
  });
});
