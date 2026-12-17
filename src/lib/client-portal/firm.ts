/**
 * The firm behind a client login: whether it is switched on, and what every
 * page must carry (name, logo, ARN — AMFI's rule that an MFD shows its name,
 * "AMFI-registered Mutual Fund Distributor" and its ARN on its website and app).
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { firstOf } from "./rows";

export type ClientFirm = {
  id: string;
  name: string;
  legalName: string | null;
  arn: string | null;
  euin: string | null;
  logoUrl: string | null;
  primaryColor: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  enabled: boolean;
};

export async function loadClientFirm(tx: Tx, tenantId: string): Promise<ClientFirm | null> {
  const r = await tx.execute(sql`
    SELECT t.id, t.display_name, t.legal_name, t.arn, t.principal_euin, t.logo_url, t.primary_color,
           t.email, t.phone, t.website, COALESCE(cps.enabled, false) AS enabled
      FROM tenants t
      LEFT JOIN client_portal_settings cps ON cps.tenant_id = t.id
     WHERE t.id = ${tenantId}::uuid AND t.deleted_at IS NULL
     LIMIT 1`);
  const x = firstOf<{
    id: string; display_name: string | null; legal_name: string | null; arn: string | null; principal_euin: string | null;
    logo_url: string | null; primary_color: string | null; email: string | null; phone: string | null; website: string | null; enabled: boolean;
  }>(r);
  if (!x) return null;
  return {
    id: x.id, name: x.display_name ?? x.legal_name ?? "Your distributor", legalName: x.legal_name ?? null,
    arn: x.arn ?? null, euin: x.principal_euin ?? null, logoUrl: x.logo_url ?? null, primaryColor: x.primary_color ?? null,
    email: x.email ?? null, phone: x.phone ?? null, website: x.website ?? null, enabled: !!x.enabled,
  };
}

/** Switch client login on or off for the firm. */
export async function setClientLoginEnabled(tx: Tx, tenantId: string, enabled: boolean, userId: string): Promise<void> {
  await tx.execute(sql`
    INSERT INTO client_portal_settings (tenant_id, enabled, updated_by, updated_at)
    VALUES (${tenantId}::uuid, ${enabled}, ${userId}::uuid, now())
    ON CONFLICT (tenant_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()`);
}

/** The sign-in address a firm gives its clients. */
export function clientLoginUrl(origin: string, tenantId: string): string {
  return `${origin.replace(/\/$/, "")}/client/login?firm=${tenantId}`;
}
