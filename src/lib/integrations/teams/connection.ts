/**
 * The firm's Microsoft 365 connection for Teams links, kept encrypted in
 * tenant_integrations (provider "microsoft_teams"). The firm registers its own
 * app in Microsoft Entra, saves its ids here, then one account signs in; that
 * account is the organiser of every link.
 */
import { and, eq, isNull } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { tenantIntegrations } from "@/db/schema/tenant_integrations";
import { decrypt, encrypt } from "@/lib/crypto";

const PROVIDER = "microsoft_teams" as const;

export type TeamsConfig = {
  directoryId: string;
  clientId: string;
  clientSecret: string;
  refreshToken?: string;
  /** The Microsoft account that signed in. */
  account?: string | null;
  /** Microsoft refused the saved sign-in: it has to be done again. */
  needsReconnect?: boolean;
};

const where = (tenantId: string) =>
  and(eq(tenantIntegrations.tenantId, tenantId), eq(tenantIntegrations.provider, PROVIDER), isNull(tenantIntegrations.userId));

export async function loadTeamsConfig(tx: Tx, tenantId: string): Promise<TeamsConfig | null> {
  const [row] = await tx.select().from(tenantIntegrations).where(where(tenantId)).limit(1);
  if (!row) return null;
  try {
    return JSON.parse(decrypt(row.encryptedConfig)) as TeamsConfig;
  } catch (err) {
    console.error(`[teams] cannot read the connection of ${tenantId}:`, (err as Error).message);
    return null;
  }
}

export async function saveTeamsConfig(tx: Tx, tenantId: string, cfg: TeamsConfig): Promise<void> {
  const encryptedConfig = encrypt(JSON.stringify(cfg));
  const done = await tx
    .update(tenantIntegrations)
    .set({ encryptedConfig, isActive: true, updatedAt: new Date() })
    .where(where(tenantId))
    .returning({ id: tenantIntegrations.id });
  if (done.length) return;
  await tx.insert(tenantIntegrations).values({ tenantId, userId: null, provider: PROVIDER, encryptedConfig, isActive: true });
}

/** Disconnecting keeps no secret and no sign-in; the two ids stay for the next time. */
export async function clearTeamsConnection(tx: Tx, tenantId: string): Promise<void> {
  const cfg = await loadTeamsConfig(tx, tenantId);
  if (cfg) await saveTeamsConfig(tx, tenantId, { directoryId: cfg.directoryId, clientId: cfg.clientId, clientSecret: "" });
}

export const isConnected = (cfg: TeamsConfig | null): cfg is TeamsConfig & { refreshToken: string } =>
  !!cfg?.clientId && !!cfg.clientSecret && !!cfg.refreshToken && !cfg.needsReconnect;
