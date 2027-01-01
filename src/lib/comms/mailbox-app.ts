/**
 * Which app a mailbox signs in with. A firm on Microsoft 365 that saved its own
 * Microsoft app (Settings → Integrations → Microsoft Teams) signs its mailbox
 * in with that app; otherwise the platform's app (env) is used. SERVER-ONLY.
 */

import type { Tx } from "@/db/client";
import { loadTeamsConfig } from "@/lib/integrations/teams/connection";
import { getOAuthCreds, type OAuthApp, type OAuthProvider } from "./oauth";

async function firmApp(tx: Tx, tenantId: string): Promise<OAuthApp | null> {
  const c = await loadTeamsConfig(tx, tenantId);
  return c?.clientId && c.clientSecret ? { clientId: c.clientId, clientSecret: c.clientSecret, directoryId: c.directoryId } : null;
}

/** The app a new sign-in uses; null when none is set up. `own` = the firm's, to be kept with the mailbox. */
export async function appForSignIn(tx: Tx, tenantId: string, provider: OAuthProvider): Promise<{ app: OAuthApp; own: boolean } | null> {
  const mine = provider === "microsoft" ? await firmApp(tx, tenantId) : null;
  if (mine) return { app: mine, own: true };
  const platform = getOAuthCreds(provider);
  return platform ? { app: platform, own: false } : null;
}

/**
 * The app a connected mailbox signed in with. Its copy stays with the mailbox,
 * so disconnecting Teams does not stop mail; a newer secret saved for the same
 * app is used at once.
 */
export async function appOfMailbox(tx: Tx, tenantId: string, kept: OAuthApp | undefined): Promise<OAuthApp | undefined> {
  if (!kept) return undefined;
  const now = await firmApp(tx, tenantId);
  return now?.clientId === kept.clientId ? now : kept;
}
