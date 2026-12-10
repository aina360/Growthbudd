/**
 * GET /plan-fit — the Plan Fit Meeting questionnaire with no login, for opening in front of a
 * firm. It reads and writes nothing on the server: meetings saved here stay in that browser.
 * The shared list is /super-admin/plan-fit, behind the Aina Admin login.
 */

import { planFitPage } from "@/lib/plan-fit/page";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET() {
  return planFitPage();
}
