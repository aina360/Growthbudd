/**
 * Which firm the current request or job is working for, and who is signed in,
 * carried across awaits (AsyncLocalStorage).
 *
 * The firm is set by `withTenant` (db/client.ts) before its first await, so the
 * caller's code after `await withTenant(...)` sees it too, and by
 * `assertAiEnabled` (lib/ai/firm-switch.ts) in the AI routes. The AI provider
 * reads it so a firm that switched AI off is refused on every path — routes,
 * workflow actions, auto-replies — without each caller having to remember.
 *
 * The signed-in person is set by `requireSession` (lib/auth/session.ts).
 * `withTenant` reads it as `app.user_id`, which is who the record Timelines
 * credit a change to, on every route without each one having to pass it.
 *
 * Node only: never import this from middleware (Edge).
 */

import { AsyncLocalStorage } from "node:async_hooks";

type Actor = { userId?: string; tenantId?: string };

const store = new AsyncLocalStorage<{ tenantId?: string; actor?: Actor }>();

/** Record the firm for everything that follows in this async flow. */
export function noteTenant(tenantId: string): void {
  if (!tenantId) return;
  const cur = store.getStore();
  if (cur?.tenantId === tenantId) return;
  store.enterWith({ ...cur, tenantId });
}

export function currentTenant(): string | null {
  return store.getStore()?.tenantId ?? null;
}

/**
 * Make room for "who is signed in" and return the function that fills it.
 *
 * Call it BEFORE the first await: what an async function sets after awaiting is
 * not seen by its caller, but a slot opened before it is, and can be filled later.
 */
export function openActorSlot(): (userId: string, tenantId: string) => void {
  const actor: Actor = {};
  store.enterWith({ ...store.getStore(), actor });
  return (userId, tenantId) => {
    actor.userId = userId;
    actor.tenantId = tenantId;
  };
}

/** The signed-in person, when they belong to this firm (never another's). */
export function signedInUser(tenantId: string): string | null {
  const actor = store.getStore()?.actor;
  return actor?.userId && actor.tenantId === tenantId ? actor.userId : null;
}
