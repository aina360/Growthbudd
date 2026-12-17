/**
 * `npm run check:sql-escapes` — catch regex escapes that a template literal
 * silently eats before the SQL reaches Postgres.
 *
 * ── The bug this exists for ─────────────────────────────────────────────────
 *
 * A `sql` tagged template (and a template passed to `sql.raw`) is cooked by
 * JavaScript first. `\D` is not a JS escape, so JS drops the backslash:
 *
 *     sql`... regexp_replace(phone, '\D', '', 'g') ...`
 *
 * reaches Postgres as `regexp_replace(phone, 'D', '', 'g')` — it strips the
 * letter D, not every non-digit. No error, no warning: phone matching quietly
 * stops working (the Vartify webhook made a duplicate lead per WhatsApp reply
 * this way, 2026-12-17). `\.` becomes `.` (any character), `\s` becomes `s`.
 *
 * Write `[^0-9]`, `[.]`, `[[:space:]]` — or double the backslash (`\\D`).
 *
 * The check parses each file with the TypeScript compiler and looks at the
 * RAW text of every `sql` template and every template literal handed to
 * `sql.raw(...)`: a single backslash followed by anything other than a real JS
 * escape (`\\ \` \$ \n \r \t \0 \u \x` and a line continuation) fails.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mts)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

const ROOTS = ["src", "scripts", "tests"];
// Every escape, read in pairs so a correct "\\D" is one escape (\\) and a D.
const ESCAPE = /\\([\s\S])/g;
// What JS itself treats as an escape — anything else loses its backslash.
const JS_ESCAPE = new Set(["\\", "`", "$", "n", "r", "t", "0", "u", "x", "\r", "\n", "'", '"']);

const isSqlTag = (tag) =>
  (ts.isIdentifier(tag) && tag.text === "sql") ||
  (ts.isPropertyAccessExpression(tag) && tag.name.text === "sql");

const isSqlRawCall = (n) =>
  ts.isCallExpression(n) &&
  ts.isPropertyAccessExpression(n.expression) &&
  n.expression.name.text === "raw" &&
  ts.isIdentifier(n.expression.expression) &&
  n.expression.expression.text === "sql";

/** Raw source text of a template's literal parts (never its ${} expressions). */
function literalParts(tpl, sf) {
  if (ts.isNoSubstitutionTemplateLiteral(tpl)) return [tpl];
  if (ts.isTemplateExpression(tpl)) return [tpl.head, ...tpl.templateSpans.map((s) => s.literal)];
  return [];
}

const problems = [];
let files = 0;
for (const root of ROOTS) {
  let list = [];
  try { list = walk(root); } catch { continue; }
  for (const file of list) {
    const text = readFileSync(file, "utf8");
    if (!text.includes("\\") || !/\bsql\b/.test(text)) continue;
    files++;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const check = (tpl) => {
      for (const part of literalParts(tpl, sf)) {
        const raw = part.getText(sf);
        for (const m of raw.matchAll(ESCAPE)) {
          if (JS_ESCAPE.has(m[1])) continue;
          const pos = part.getStart(sf) + m.index;
          const { line } = sf.getLineAndCharacterOfPosition(pos);
          problems.push(`${file}:${line + 1}  ${m[0]}  →  ${text.split("\n")[line].trim().slice(0, 140)}`);
        }
      }
    };
    const visit = (n) => {
      if (ts.isTaggedTemplateExpression(n) && isSqlTag(n.tag)) check(n.template);
      if (isSqlRawCall(n)) for (const a of n.arguments) if (ts.isTemplateLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) check(a);
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
}

if (problems.length) {
  console.error(`[check:sql-escapes] ${problems.length} regex escape(s) inside SQL templates lose their backslash in JavaScript:\n`);
  for (const p of problems) console.error("  " + p);
  console.error("\nWrite [^0-9] / [.] / [[:space:]] instead, or double the backslash (\\\\D). See the header of this script.");
  process.exit(1);
}
console.log(`[check:sql-escapes] ✓ no lost regex escapes in SQL templates (${files} files scanned)`);
