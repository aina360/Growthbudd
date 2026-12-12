/**
 * Tasks → the client's PAN beside the client's name (2026-12-09, Akshar Invest):
 * under the name on the board's cards, and a column of its own after Client / Lead
 * in the list. The whole PAN, not masked (the firm's choice).
 *
 * Three things must all hold for a PAN to reach the browser:
 *   1. the firm's `taskClientPan` switch is on;
 *   2. the viewer's licence does not hide PAN (`investor.pan`, the same field
 *      gate every client screen uses);
 *   3. the task's client is one the viewer may see — the page already blanks the
 *      client's name when it is not (taskClientVisibleSql), and the PAN with it.
 * A client with no PAN of their own (a minor filed under the guardian's, an
 * import key) shows nothing — `ownPan` never lets a stored key through.
 */

import { loadTenantLicense } from "@/lib/auth/license";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import { ownPan } from "@/lib/investors/pan-display";

export const TASK_CLIENT_PAN_FLAG = "taskClientPan";

type SessionLike = { tenantId: string; roles: string[] };

export async function taskClientPanShown(session: SessionLike): Promise<boolean> {
  const license = await loadTenantLicense(session.tenantId, session.roles);
  return license.featureFlags?.[TASK_CLIENT_PAN_FLAG] === true && isFieldAllowed(license, "investor", "pan");
}

/** What a row carries to the browser: the client's own PAN, or null. */
export function taskRowPan(stored: string | null | undefined, shown: boolean): string | null {
  return shown ? ownPan(stored) : null;
}
