/**
 * The server half of Business Entries → client's PAN (see entry-pan.ts).
 *
 * A PAN reaches the browser only when all of these hold: the firm's switch is
 * on, the viewer's licence does not hide PAN, and the client is one the viewer
 * may see. Only the client's OWN PAN (`ownPan`): a minor filed under the
 * guardian's, or a client with no PAN, gives nothing. SERVER-ONLY.
 */

import { and, eq, sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { investors } from "@/db/schema";
import { loadTenantLicense } from "@/lib/auth/license";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import type { SessionUser } from "@/lib/auth/session";
import { isClientVisible } from "@/lib/transactions/client-scope";
import { ownPan } from "@/lib/investors/pan-display";
import { ENTRY_PAN_FLAG } from "./entry-pan";

export async function entryPanShown(session: { tenantId: string; roles: string[] }): Promise<boolean> {
  const license = await loadTenantLicense(session.tenantId, session.roles);
  return license.featureFlags?.[ENTRY_PAN_FLAG] === true && isFieldAllowed(license, "investor", "pan");
}

async function clientOwnPan(tx: Tx, tenantId: string, investorId: string): Promise<string | null> {
  const [inv] = await tx
    .select({ pan: investors.pan })
    .from(investors)
    .where(and(eq(investors.id, investorId), eq(investors.tenantId, tenantId)))
    .limit(1);
  return ownPan(inv?.pan);
}

/** The picked client's own PAN, or null. Ask `entryPanShown` first. */
export async function loadEntryClientPan(tx: Tx, session: SessionUser, investorId: string): Promise<string | null> {
  if (!(await isClientVisible(tx, session, investorId))) return null;
  return clientOwnPan(tx, session.tenantId, investorId);
}

/** The PAN one entry shows: the typed one, else the client's. Nothing for a client the viewer cannot see. */
export async function entryPanFor(
  tx: Tx, session: SessionUser, entry: { investorId: string | null; pan: string | null },
): Promise<string | null> {
  if (!entry.investorId) return entry.pan || null;
  if (!(await isClientVisible(tx, session, entry.investorId))) return null;
  return entry.pan || clientOwnPan(tx, session.tenantId, entry.investorId);
}

/** What to store for a typed PAN: null when blank or the client's own, so the entry follows the profile. */
export async function entryPanToStore(
  tx: Tx, tenantId: string, investorId: string | null | undefined, typed: string | null | undefined,
): Promise<string | null> {
  if (!typed) return null;
  if (!investorId) return typed;
  return (await clientOwnPan(tx, tenantId, investorId)) === typed ? null : typed;
}

/** `ownPan` in SQL, for the export: the stored value as the client's own PAN, else NULL. */
export function ownPanSql(col: SQL): SQL {
  const v = sql`upper(btrim(${col}))`;
  return sql`CASE
    WHEN ${v} ~ '^[A-Z]{5}[0-9]{4}[A-Z]$' THEN ${v}
    WHEN ${v} ~ '^MINOR:[A-Z]{5}[0-9]{4}[A-Z]$' THEN substr(${v}, 7)
  END`;
}
