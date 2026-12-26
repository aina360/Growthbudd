/**
 * Who sees and keeps the training record.
 *
 *   firm    the owner, and anyone with "Manage team trainings" who is not
 *           limited to a branch: every training, every person.
 *   branch  a branch head: trainings their branch's people are on (and the ones
 *           they set up), showing only their branch's people. They may change
 *           only the trainings they set up; attendance, for their own people.
 *   self    everyone else: the trainings they are on, and their own result.
 */

import { sql, type SQL } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { can, type Capability } from "@/lib/auth/rbac";
import { isBranchScoped } from "@/lib/leads/access";

export const TRAINING_CAP: Capability = "training.manage";

export type TrainingScope =
  | { kind: "firm"; userId: string }
  | { kind: "branch"; userId: string; branchId: string }
  | { kind: "self"; userId: string };

export function canManageTrainings(session: SessionUser): boolean {
  return can(session.roles, TRAINING_CAP, session.permissions);
}

export function trainingScope(session: SessionUser): TrainingScope {
  if (!canManageTrainings(session)) return { kind: "self", userId: session.userId };
  if (isBranchScoped(session) && session.branchId && !can(session.roles, "dashboard.view.all_branches", session.permissions)) {
    return { kind: "branch", userId: session.userId, branchId: session.branchId };
  }
  return { kind: "firm", userId: session.userId };
}

/** May this person see user `userId`'s place in a training? `userId` is SQL. */
export function personVisible(scope: TrainingScope, userId: SQL): SQL {
  if (scope.kind === "firm") return sql`TRUE`;
  if (scope.kind === "self") return sql`${userId} = ${scope.userId}::uuid`;
  return sql`(${userId} = ${scope.userId}::uuid OR EXISTS (SELECT 1 FROM users bu WHERE bu.id = ${userId} AND bu.branch_id = ${scope.branchId}::uuid))`;
}

/** May this person see the training at all? For rows of team_trainings under `alias`. */
export function trainingVisible(scope: TrainingScope, alias = "team_trainings"): SQL {
  if (scope.kind === "firm") return sql`TRUE`;
  const t = sql.raw(alias);
  const on = sql`EXISTS (SELECT 1 FROM team_training_attendees va WHERE va.training_id = ${t}.id AND ${personVisible(scope, sql`va.user_id`)})`;
  return scope.kind === "self" ? on : sql`(${t}.created_by = ${scope.userId}::uuid OR ${on})`;
}

/** Change its details, cancel or delete it. */
export function mayEditTraining(scope: TrainingScope, training: { createdBy: string | null }): boolean {
  return scope.kind === "firm" || (scope.kind === "branch" && training.createdBy === scope.userId);
}
