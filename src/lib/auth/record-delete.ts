/**
 * The "Delete records" permission (`records.delete`, 2026-12-16): one tick per
 * team member that covers deleting in every module. It is needed ON TOP OF the
 * module's own permission, never instead of it.
 *
 * Enforced in two places:
 *   - every `DELETE /api/...` request, by src/middleware.ts, so a new delete
 *     route is covered without doing anything;
 *   - by `requireRecordDelete` in the route itself for a delete sent as a POST
 *     (bulk bars, "empty families") and for master values.
 *
 * Pure and Edge-safe: the middleware imports it.
 */

import { can } from "./rbac";

export const RECORD_DELETE_CAP = "records.delete" as const;
export const RECORD_DELETE_MESSAGE = "You don't have permission to delete records. Ask your Owner / Admin.";

/**
 * DELETE routes that do not delete a record: signing a device out, stopping to
 * watch, unlinking, disconnecting, resetting a setting, removing access, or
 * only changing a status (cancel, archive, terminate — the record stays in its
 * list). Anything not listed here, or in DELETE_ONLY_WHEN, needs the permission.
 */
export const DELETE_EXEMPT: readonly RegExp[] = [
  /^\/api\/devices$/, // this device's push token, on sign-out
  /^\/api\/me\/devices\/[^/]+$/, // "log out this device"
  /^\/api\/ai\/chats\/[^/]+$/, // one's own assistant chat history
  /^\/api\/saved-filters\/[^/]+$/, // one's own saved list filter; no record is removed
  /^\/api\/tasks\/[^/]+\/watchers$/, // stop watching a task
  /^\/api\/families\/[^/]+\/members$/, // unmapping, which has its own "Remove clients from families"
  /^\/api\/sop-links$/, // unlinking an SOP from a process or task type
  /^\/api\/risk-profiles\/draft$/, // discarding unfinished answers; no profile is removed
  /^\/api\/employees\/[^/]+$/, // removing a team member's access ("Manage team & permissions")
  /^\/api\/investors\/[^/]+\/portal-access$/, // revoking a client's portal login
  /^\/api\/integrations\/nse-mf$/, // disconnecting an integration
  /^\/api\/settings\/email-sender$/,
  /^\/api\/settings\/integrations\/[^/]+$/,
  /^\/api\/settings\/dashboard-thresholds$/, // back to the default values
  /^\/api\/settings\/ui-layout$/, // back to the default layout
  // Status changes.
  /^\/api\/insurance\/[^/]+$/, // cancel a policy
  /^\/api\/campaigns\/[^/]+$/, // cancel a campaign
  /^\/api\/review-meetings\/[^/]+$/, // cancel a meeting (deleting one is …/purge)
  /^\/api\/goals\/[^/]+$/, // archive a goal
  /^\/api\/templates\/[^/]+$/, // archive a template
  /^\/api\/amc-empanelments\/[^/]+$/, // terminate
  /^\/api\/sub-distributors\/[^/]+$/, // terminate
  /^\/api\/product-offerings\/[^/]+$/, // discontinue
  /^\/api\/legal-registrations\/[^/]+$/, // mark surrendered
  /^\/api\/payroll\/incentives\/plans\/[^/]+$/, // switch off
  /^\/api\/onboarding\/[^/]+$/, // abandon a journey
  /^\/api\/sip-rejections\/[^/]+$/, // mark not recoverable
  // Deletes some values and only switches others off, so the route asks itself.
  /^\/api\/masters\/[^/]+$/,
];

/** Routes that both cancel and delete: the permission is needed only for the delete. */
export const DELETE_ONLY_WHEN: readonly { path: RegExp; param: string; value: string }[] = [
  { path: /^\/api\/business-entries\/[^/]+$/, param: "mode", value: "delete" }, // else "cancel"
  { path: /^\/api\/proposals\/[^/]+$/, param: "mode", value: "delete" }, // else marked rejected
  { path: /^\/api\/service-requests\/[^/]+$/, param: "permanent", value: "1" }, // else closed
];

/** Does this request need the permission? Only asks about the DELETE method. */
export function needsRecordDelete(method: string, pathname: string, query?: URLSearchParams): boolean {
  if (method.toUpperCase() !== "DELETE" || !pathname.startsWith("/api/")) return false;
  const path = pathname.replace(/\/+$/, "");
  if (DELETE_EXEMPT.some((re) => re.test(path))) return false;
  const when = DELETE_ONLY_WHEN.find((w) => w.path.test(path));
  return when ? query?.get(when.param) === when.value : true;
}

export function canDeleteRecords(session: { roles: string[]; permissions?: string[] | null }): boolean {
  return can(session.roles, RECORD_DELETE_CAP, session.permissions);
}

/** For a delete that arrives as a POST. Throws the 403 `handleApiError` understands. */
export function requireRecordDelete(session: { roles: string[]; permissions?: string[] | null }): void {
  if (!canDeleteRecords(session)) throw Object.assign(new Error(RECORD_DELETE_MESSAGE), { status: 403 });
}
