/**
 * Who the assistant is working for, for one chat turn. Shared by the read-only
 * tools (tools.ts) and the proposals (actions.ts), which import it from here so
 * neither imports the other.
 */

import type { SessionUser } from "@/lib/auth/session";
import type { ActionDraft } from "./action-types";

export type AssistantCtx = {
  tenantId: string;
  userId: string;
  branchId: string | null;
  roles: string[];
  /** The user's custom permission list (allow-list) — narrows what they see. */
  permissions?: string[] | null;
  mobile?: boolean;
  /** Proposals made during this turn (a task, tasks, a meeting). The chat
   *  route saves them and shows each as a card the user approves — nothing
   *  in the assistant ever carries one out by itself. */
  proposals?: ActionDraft[];
};

/**
 * The caller as a session, for the shared access helpers. Every tool scopes
 * its rows to what this user may see (lib/ai/scope.ts) — the assistant must
 * never answer with a client, lead, task or meeting the user could not open.
 */
export function ctxSession(ctx: AssistantCtx): SessionUser {
  return {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    branchId: ctx.branchId ?? undefined,
    roles: ctx.roles,
    permissions: ctx.permissions ?? undefined,
    mobile: ctx.mobile || undefined,
    email: "",
    name: "",
  } as SessionUser;
}
