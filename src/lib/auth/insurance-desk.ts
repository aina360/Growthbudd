/**
 * The insurance desk (2026-12-30): a firm whose insurance team works apart from
 * its investment team — same clients, separate permissions.
 *
 * With the firm's "insuranceDesk" switch on, a login whose only role is
 * Insurance team starts with the list below instead of the role's defaults: their
 * insurance work, clients, leads, meetings and the insurance reports, and no
 * investment amounts. A head is also ticked "See the whole firm's insurance book". It is written to the person as
 * ordinary custom permissions, so the owner sees every tick on their page and
 * can change it, and nothing else in the CRM has to know about desks.
 *
 * Their menu holds the insurance items only (lib/nav/short-menu.ts).
 */

import { ALL_CAPABILITIES, can, type Capability } from "./rbac";

export const INSURANCE_DESK_FLAG = "insuranceDesk";

const GIVEN: Capability[] = [
  "investor.view.insurance",
  "investor.edit.assigned",
  "lead.view.assigned",
  "lead.view.insurance",
  "lead.edit.assigned",
  "review_meeting.manage.assigned",
  "reports.insurance",
];

/** What the role has that shows a client's investments. */
const WITHHELD: Capability[] = ["investor.amounts.view", "dashboard.view.rm", "proposal.view"];

export const INSURANCE_DESK_PERMISSIONS: Capability[] = ALL_CAPABILITIES.filter(
  (c) => GIVEN.includes(c) || (can(["insurance_team"], c) && !WITHHELD.includes(c)),
);

type Flags = Record<string, unknown> | null | undefined;

/** The custom permissions a person with these roles starts with; null = the roles' own defaults. */
export function startingPermissions(roles: string[], flags: Flags): string[] | null {
  if (flags?.[INSURANCE_DESK_FLAG] !== true) return null;
  return roles.length > 0 && roles.every((r) => r === "insurance_team") ? [...INSURANCE_DESK_PERMISSIONS] : null;
}

const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/**
 * The permissions to store when a person's roles or ticks change. Someone who
 * joins the desk with no ticks of their own gets its list; someone who leaves
 * it still carrying that list, untouched, goes back to their new role's
 * defaults. Ticks an owner set by hand are kept.
 */
export function permissionsAfterChange(
  before: { roles: string[]; permissions: string[] | null },
  after: { roles: string[]; permissions: string[] | null },
  flags: Flags,
): string[] | null {
  const start = startingPermissions(after.roles, flags);
  if (!after.permissions?.length) return start ?? after.permissions;
  const old = startingPermissions(before.roles, flags);
  const moved = !same(before.roles, after.roles);
  // A head's list is the same one with the whole team's book ticked.
  const untouched = old && (same(after.permissions, old) || same(after.permissions, [...old, "insurance.view.all"]));
  return moved && untouched ? start : after.permissions;
}
