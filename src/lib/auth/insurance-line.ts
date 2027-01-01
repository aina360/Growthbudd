/**
 * The insurance line this person works on, put on the request's session for a
 * firm with the switch on. What it means is in lib/insurance/staff-line.ts.
 * The owner and platform staff always work on both.
 */

import { TEAM_LINES_FLAG } from "@/lib/insurance/staff-line";
import { parseLine } from "@/lib/insurance/line-filter";
import type { SessionUser } from "./jwt";
import { loadTenantLicense } from "./license";

export async function applyInsuranceLine(session: SessionUser, stored: string | null): Promise<void> {
  const line = parseLine(stored);
  delete session.insuranceLine;
  if (!line || session.isPlatformAdmin || session.roles.some((r) => r === "owner" || r.startsWith("platform_"))) return;
  const lic = await loadTenantLicense(session.tenantId, session.roles);
  if (lic.featureFlags?.[TEAM_LINES_FLAG] === true) session.insuranceLine = line;
}
