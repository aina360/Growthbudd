/**
 * The insurance line this person works on, put on the request's session for a
 * firm with the switch on. What it means is in lib/insurance/staff-line.ts.
 * The owner and platform staff always work on both.
 *
 * With it goes the own-book rule (2027-01-01): at the same firm, the insurance
 * team's heads see the whole team's work and everyone else their own. A head is
 * who has "See the whole firm's insurance book" ticked.
 */

import { TEAM_LINES_FLAG } from "@/lib/insurance/staff-line";
import { parseLine } from "@/lib/insurance/line-filter";
import type { SessionUser } from "./jwt";
import { loadTenantLicense } from "./license";
import { can } from "./rbac";

/** The registers' own test of a manager (lib/insurance/register-access.ts registerSeesAll). */
const HEAD_CAPS = ["insurance.view.all", "investor.view.all", "compliance.view"] as const;

export async function applyInsuranceLine(session: SessionUser, stored: string | null): Promise<void> {
  const line = parseLine(stored);
  delete session.insuranceLine;
  delete session.insuranceOwnBook;
  const ownBook = session.roles.includes("insurance_team") && !HEAD_CAPS.some((c) => can(session.roles, c, session.permissions));
  if ((!line && !ownBook) || session.isPlatformAdmin || session.roles.some((r) => r === "owner" || r.startsWith("platform_"))) return;
  const lic = await loadTenantLicense(session.tenantId, session.roles);
  if (lic.featureFlags?.[TEAM_LINES_FLAG] !== true) return;
  if (line) session.insuranceLine = line;
  if (ownBook) session.insuranceOwnBook = true;
}
