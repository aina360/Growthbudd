/**
 * The gate every Daily Activities page opens with. Called in each page, not in a
 * layout: Next renders a page alongside its layout, so a layout check alone
 * would not stop the page from loading its data.
 */

import { notFound } from "next/navigation";
import { requirePageSession } from "@/lib/auth/session";
import { activityViewer, canEditActivities, dailyActivitiesEnabled } from "./access";

export async function requireDailyActivityPage() {
  const session = await requirePageSession();
  if (!(await dailyActivitiesEnabled(session))) notFound();
  return {
    session,
    viewer: activityViewer(session),
    canEdit: canEditActivities(session),
    context: { userId: session.userId, branchId: session.branchId, roles: session.roles },
  };
}
