/**
 * Who may use the Agency Master: whoever may see insurance reads it; whoever may
 * record a policy adds, edits, imports and deletes agencies.
 */
import { can } from "@/lib/auth/rbac";

type SessionLike = { roles: string[]; permissions?: string[] | null };

export const canViewAgencies = (s: SessionLike) => can(s.roles, "insurance.view", s.permissions);
export const canManageAgencies = (s: SessionLike) => can(s.roles, "insurance.write", s.permissions);
