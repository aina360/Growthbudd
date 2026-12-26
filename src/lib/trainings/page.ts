/** What every Team Trainings page starts from. Called in each page, not a layout. */

import { requirePageSession } from "@/lib/auth/session";
import { trainingScope } from "./access";

export async function requireTrainingPage() {
  const session = await requirePageSession();
  const scope = trainingScope(session);
  return {
    session,
    scope,
    canManage: scope.kind !== "self",
    context: { userId: session.userId, branchId: session.branchId, roles: session.roles },
  };
}
