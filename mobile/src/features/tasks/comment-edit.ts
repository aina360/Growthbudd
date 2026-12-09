/**
 * Editing your own task comment (CRM 3b535e65, web TaskComments). Pure.
 *
 * The PATCH replaces the comment's mentions, so the ones it already had are
 * sent back — except a teammate whose "@Name" was taken out of the text. One
 * whose name is not in the team list cannot be checked, so it is kept.
 */

export function keptMentions(earlier: readonly string[] | null | undefined, body: string, team: ReadonlyArray<{ id: string; name: string | null }>): string[] {
  return [...new Set((earlier ?? []).filter((id) => {
    const who = team.find((t) => t.id === id);
    return !who?.name || body.includes(`@${who.name}`);
  }))];
}

/** Written once, createdAt and updatedAt are the same instant; an edit moves updatedAt. */
export function wasEdited(c: { createdAt?: string | null; updatedAt?: string | null }): boolean {
  if (!c.updatedAt || !c.createdAt) return false;
  const a = new Date(c.createdAt).getTime(), b = new Date(c.updatedAt).getTime();
  return Number.isFinite(a) && Number.isFinite(b) && b - a > 1000;
}

/** Only the comment's author edits it — nobody rewrites another person's words. */
export const canEditComment = (c: { authorId?: string | null }, myId: string | null | undefined) => !!myId && c.authorId === myId;
