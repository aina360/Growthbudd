/**
 * Does a file input's accept list ("image/*,.pdf") allow this file? The rule a
 * browser applies to its own picker, used for files dropped on a field
 * (components/ui/FileDrop.tsx). An empty list takes anything.
 */
export function acceptsFile(accept: string, file: { name: string; type: string }): boolean {
  const tokens = accept.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!tokens.length) return true;
  const name = file.name.toLowerCase();
  const type = (file.type || "").toLowerCase();
  return tokens.some((t) =>
    t.startsWith(".") ? name.endsWith(t) : t.endsWith("/*") ? type.startsWith(t.slice(0, -1)) : type === t,
  );
}
