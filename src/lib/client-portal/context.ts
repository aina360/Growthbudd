/**
 * The signed-in client and their firm, once per request (React cache), for
 * the layout and the page to share. Server only.
 */
import { cache } from "react";
import { redirect } from "next/navigation";
import { withTenant, type Tx } from "@/db/client";
import { loadClientFirm, type ClientFirm } from "./firm";
import { readClientSession, type ClientSession } from "./session";

export type PortalContext = { session: ClientSession; firm: ClientFirm };

export const portalContext = cache(async (): Promise<PortalContext> => {
  const session = await readClientSession();
  if (!session) redirect("/client/login");
  const firm = await withTenant(session.tenantId, (tx) => loadClientFirm(tx, session.tenantId));
  if (!firm || !firm.enabled) redirect("/client/login");
  return { session, firm };
});

/** Run a read for the member being viewed, inside the firm's tenant. */
export async function forViewed<T>(fn: (tx: Tx, investorId: string, ctx: PortalContext) => Promise<T>): Promise<T> {
  const ctx = await portalContext();
  return withTenant(ctx.session.tenantId, (tx) => fn(tx, ctx.session.viewing.id, ctx));
}
