/**
 * Tags on a lead or a client — the rules shared by the browser and the server.
 *
 * A tag is plain text in the record's own `tags` list (leads.tags,
 * investors.tags), so the Tags column, the Tags filter, "Update a field" and
 * the imports all read the same thing. Two tags are the same tag when they
 * read the same: "Diwali Gift" and "diwali gift" are one, and the spelling the
 * firm used first is kept.
 */
export const TAG_MAX_LENGTH = 40;
export const TAGS_PER_RECORD = 20;

/** One tidy line. A comma separates filter values in the address bar, so a tag never holds one. */
export function cleanTag(raw: string): string {
  return raw.replace(/[,\s]+/g, " ").trim().slice(0, TAG_MAX_LENGTH).trim();
}

export const tagKey = (t: string): string => cleanTag(t).toLowerCase();

/** Deleting a tag takes it off every lead and client in the firm: the Owner / Admin only. */
export const mayDeleteTags = (roles: readonly string[]): boolean => roles.includes("owner");

export function readTags(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === "string" && t.trim() !== "") : [];
}

/** The spelling already in use for this tag, else the tidied text. */
export function knownSpelling(tag: string, known: readonly string[]): string {
  const key = tagKey(tag);
  return known.find((k) => tagKey(k) === key) ?? cleanTag(tag);
}

export function withTag(tags: readonly string[], tag: string): string[] {
  const clean = cleanTag(tag);
  if (!clean || tags.some((t) => tagKey(t) === tagKey(clean))) return [...tags];
  return [...tags, clean];
}

export function withoutTag(tags: readonly string[], tag: string): string[] {
  return tags.filter((t) => tagKey(t) !== tagKey(tag));
}

/** Suggestions for what has been typed: not already on the record, a match at the start first. */
export function suggestTags(known: readonly string[], onRecord: readonly string[], typed: string, limit = 8): string[] {
  const have = new Set(onRecord.map(tagKey));
  const q = tagKey(typed);
  const pool = known.filter((t) => !have.has(tagKey(t)) && (!q || tagKey(t).includes(q)));
  if (!q) return pool.slice(0, limit);
  return [...pool].sort((a, b) => Number(tagKey(b).startsWith(q)) - Number(tagKey(a).startsWith(q))).slice(0, limit);
}
