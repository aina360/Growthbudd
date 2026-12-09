/**
 * "By team member": a button per person with their count of tasks, leads or
 * opportunities; a click lists theirs. The shared half of
 * lib/{tasks,leads,opportunities}/team-strip.ts, each of which names its own
 * firm switch. The card is components/common/TeamStrip.tsx.
 */

import { loadTenantLicense } from "@/lib/auth/license";

type SessionLike = { tenantId: string; roles: string[] };

/**
 * Two gates, both needed: the viewer is an Owner / Admin — not a branch head,
 * nor anyone granted "view all" — and their firm has the module's switch
 * (Aina Admin → the firm → Feature flags).
 */
export async function ownerTeamStripEnabled(session: SessionLike, flag: string): Promise<boolean> {
  if (!session.roles.includes("owner")) return false;
  const license = await loadTenantLicense(session.tenantId, session.roles);
  return license.featureFlags?.[flag] === true;
}

export type TeamPerson = { id: string; name: string | null; status: string | null; roles: string[] | null };
export type TeamChip = { id: string; name: string; count: number; former: boolean };

/**
 * One button per active team member, those with nothing included. Someone no
 * longer active appears only while the list still holds records of theirs, so
 * the owner can find them. Most first, then by name.
 */
export function teamChips(people: TeamPerson[], counts: ReadonlyMap<string, number>): TeamChip[] {
  return people
    .filter((p) => !(p.roles?.length === 1 && p.roles[0] === "investor"))
    .map((p) => ({ id: p.id, name: p.name?.trim() || "—", count: counts.get(p.id) ?? 0, former: p.status !== "active" }))
    .filter((c) => !c.former || c.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "en-IN"));
}

/**
 * Where a button goes: the same page and filters, with `key` set to that person
 * — or, when they are already the only one chosen, to everybody again (`id`
 * null does that too). The page number, and `drop`, do not come along.
 */
export function teamStripHref(
  path: string,
  key: string,
  params: Record<string, string | undefined>,
  id: string | null,
  drop: string[] = [],
): string {
  const next = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value && name !== key && name !== "page" && !drop.includes(name)) next.set(name, value);
  }
  if (id && params[key] !== id) next.set(key, id);
  const qs = next.toString();
  return qs ? `${path}?${qs}` : path;
}
