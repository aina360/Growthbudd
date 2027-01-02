/**
 * Which characters a number field takes. A field says it is one the way the
 * browser already knows: type="number" or "tel", or inputMode "decimal",
 * "numeric" or "tel". `NumbersOnlyGuard` applies this to every such field.
 */
export type FieldMarks = { type: string; inputMode: string; letters?: string };

/** What the field holds, or null when it takes any text. `data-letters="ok"` opts a field out. */
export function numberKind(f: FieldMarks): "number" | "phone" | null {
  if (f.letters === "ok") return null;
  if (f.type === "tel" || f.inputMode === "tel") return "phone";
  if (f.type === "number" || f.inputMode === "decimal" || f.inputMode === "numeric") return "number";
  return null;
}

/** Typed characters a field of this kind may take. A browser lets "e" into a number field; this does not. */
export function takes(kind: "number" | "phone", text: string): boolean {
  return kind === "phone" ? !/\p{L}/u.test(text) : !/[^0-9\s.,+\-/:()%₹]/.test(text);
}

/**
 * Pasted text as the field may take it: "Rs. 5,000/-" is 5,000. Null when words
 * are left, because "5 lakh" cut down to 5 would be a wrong amount.
 */
export function cleanPaste(kind: "number" | "phone", text: string): string | null {
  const bare = kind === "phone" ? text.trim() : text.replace(/₹|\brs\b\.?|\binr\b/gi, "").replace(/\/-\s*$/, "").trim();
  return takes(kind, bare) ? bare : null;
}
