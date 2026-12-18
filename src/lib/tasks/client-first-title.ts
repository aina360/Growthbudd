/**
 * Tasks → the client's name BEFORE the task's subject (2026-12-18, Shah Financial
 * Services, ARN-173086). With the firm switch `taskClientFirstTitle` the Tasks list
 * and board draw "<client> · <subject>" where they used to draw "<subject>".
 *
 * Display only: the task's stored title is never changed, so search, exports, the
 * task page and every notification still read the subject as typed. The name is the
 * one the page already sends for the task's client (or lead) — blank when the viewer
 * may not see that record — so nothing new reaches the browser.
 */

export const TASK_CLIENT_FIRST_TITLE_FLAG = "taskClientFirstTitle";

export const CLIENT_TITLE_SEPARATOR = " · ";

/** "<client> · <subject>"; just the subject when there is no (visible) client or the subject already starts with the name. */
export function clientFirstTitle(clientName: string | null | undefined, title: string, on: boolean): string {
  if (!on) return title;
  const name = (clientName ?? "").trim();
  if (!name) return title;
  if (title.trim().toLowerCase().startsWith(name.toLowerCase())) return title;
  return `${name}${CLIENT_TITLE_SEPARATOR}${title}`;
}
