/**
 * Rewriting one entry of a lead's text log (`leads.follow_up_notes`). Pure.
 *
 * The log is blocks of `[2026-05-24 10:30 · call · Pooja Shah]` + the note,
 * separated by `---` (read by `fromLeadNotes`, lib/timeline). A note logged
 * through the lead page is also an `activities` row, and the two show once only
 * while their text matches — so editing either must rewrite both.
 */

const SEPARATOR = "\n\n---\n\n";

export type LeadNoteBlock = { at: number; author: string; body: string };

/** A note holding the separator itself would split into two entries. */
export const safeNoteText = (text: string) => text.replace(/\r\n/g, "\n").replace(/\n\n---(?=\n\n)/g, "\n\n- - -");

function parse(block: string): (LeadNoteBlock & { header: string }) | null {
  const m = block.match(/^\[(.+?)\]\n([\s\S]*)$/);
  if (!m) return null;
  const parts = m[1].split(" · ");
  const stamp = parts[0]?.match(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2})/)?.[1];
  const at = stamp ? Date.parse(stamp.replace(" ", "T") + ":00Z") : NaN;
  if (Number.isNaN(at)) return null;
  return { header: m[1], at, author: parts.slice(2).join(" · ").trim(), body: m[2].trim() };
}

/**
 * Rewrite the first entry `match` accepts (an empty `next` removes it). Every
 * other entry is left exactly as it is. Null when nothing matched.
 */
export function rewriteLeadNoteBlock(
  log: string | null | undefined,
  match: (block: LeadNoteBlock) => boolean,
  next: string,
): { log: string; block: LeadNoteBlock } | null {
  if (!log) return null;
  const blocks = log.split(SEPARATOR);
  for (let i = 0; i < blocks.length; i++) {
    const found = parse(blocks[i]);
    if (!found || !match(found)) continue;
    const text = safeNoteText(next).trim();
    if (text) blocks[i] = `[${found.header}]\n${text}`;
    else blocks.splice(i, 1);
    return { log: blocks.join(SEPARATOR), block: { at: found.at, author: found.author, body: found.body } };
  }
  return null;
}
