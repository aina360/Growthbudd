/**
 * The firm's side of the client login: the link to give clients, each
 * client's status (switched off, invited, last signed in) and how much the
 * firm's clients use it. Callers are inside withTenant.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { firstOf, rowsOf, type Num, type When } from "./rows";
import { appBaseUrl } from "@/lib/share-tokens/sample";
import { canonicalHostForTenant, appBaseDomain } from "@/lib/tenant/host";
import { aliveClient } from "@/lib/metrics/scope";
import { clientLoginUrl } from "./firm";

/** The firm's own host when it has one (white-label), else the app's. */
export async function firmLoginLink(tx: Tx, tenantId: string): Promise<string> {
  const t = firstOf<{ subdomain: string | null; custom_domain: string | null; custom_domain_verified_at: string | Date | null }>(
    await tx.execute(sql`SELECT subdomain, custom_domain, custom_domain_verified_at FROM tenants WHERE id = ${tenantId}::uuid`),
  );
  const host = t ? canonicalHostForTenant({ subdomain: t.subdomain, customDomain: t.custom_domain, customDomainVerifiedAt: t.custom_domain_verified_at }) : null;
  const origin = host && host !== appBaseDomain() ? `https://${host}` : appBaseUrl();
  return clientLoginUrl(origin, tenantId);
}

export type ClientLoginStatus = {
  firmEnabled: boolean;
  disabled: boolean;
  invitedAt: string | null;
  firstLoginAt: string | null;
  lastLoginAt: string | null;
  loginCount: number;
  hasMobile: boolean;
  hasEmail: boolean;
};

export async function clientLoginStatus(tx: Tx, tenantId: string, investorId: string): Promise<ClientLoginStatus | null> {
  const r = await tx.execute(sql`
    SELECT COALESCE(cps.enabled, false) AS firm_enabled, st.disabled_at, st.invited_at, st.first_login_at, st.last_login_at,
           COALESCE(st.login_count, 0) AS login_count,
           (length(regexp_replace(COALESCE(i.phone, ''), '\\D', '', 'g')) >= 10) AS has_mobile,
           (COALESCE(i.email, '') LIKE '%@%') AS has_email
      FROM investors i
      LEFT JOIN client_portal_settings cps ON cps.tenant_id = i.tenant_id
      LEFT JOIN client_portal_status st ON st.tenant_id = i.tenant_id AND st.investor_id = i.id
     WHERE i.id = ${investorId}::uuid AND i.tenant_id = ${tenantId}::uuid AND i.deleted_at IS NULL
     LIMIT 1`);
  const x = firstOf<{
    firm_enabled: boolean; disabled_at: When; invited_at: When; first_login_at: When; last_login_at: When;
    login_count: Num; has_mobile: boolean; has_email: boolean;
  }>(r);
  if (!x) return null;
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  return {
    firmEnabled: !!x.firm_enabled, disabled: !!x.disabled_at, invitedAt: iso(x.invited_at), firstLoginAt: iso(x.first_login_at),
    lastLoginAt: iso(x.last_login_at), loginCount: Number(x.login_count ?? 0), hasMobile: !!x.has_mobile, hasEmail: !!x.has_email,
  };
}

export async function setClientDisabled(tx: Tx, tenantId: string, investorId: string, disabled: boolean, userId: string): Promise<void> {
  await tx.execute(sql`
    INSERT INTO client_portal_status (tenant_id, investor_id, disabled_at, disabled_by)
    VALUES (${tenantId}::uuid, ${investorId}::uuid, ${disabled ? new Date() : null}, ${disabled ? userId : null})
    ON CONFLICT (tenant_id, investor_id) DO UPDATE SET disabled_at = EXCLUDED.disabled_at, disabled_by = EXCLUDED.disabled_by`);
  if (disabled) {
    await tx.execute(sql`UPDATE client_sessions SET revoked_at = now()
                          WHERE tenant_id = ${tenantId}::uuid AND investor_id = ${investorId}::uuid AND revoked_at IS NULL`);
  }
}

export async function markInvited(tx: Tx, tenantId: string, investorId: string, userId: string): Promise<void> {
  await tx.execute(sql`
    INSERT INTO client_portal_status (tenant_id, investor_id, invited_at, invited_by)
    VALUES (${tenantId}::uuid, ${investorId}::uuid, now(), ${userId}::uuid)
    ON CONFLICT (tenant_id, investor_id) DO UPDATE SET invited_at = now(), invited_by = EXCLUDED.invited_by`);
}

export type AdoptionRow = { rmId: string | null; rmName: string; clients: number; reachable: number; invited: number; everIn: number; in30: number };

/** Per RM: live clients, those with a mobile or email, invited, ever signed in, signed in the last 30 days. */
export async function clientLoginAdoption(tx: Tx, tenantId: string): Promise<{ rows: AdoptionRow[]; total: AdoptionRow }> {
  const r = await tx.execute(sql`
    SELECT i.rm_id, COALESCE(u.name, 'No RM') AS rm_name,
           count(*)::int AS clients,
           count(*) FILTER (WHERE length(regexp_replace(COALESCE(i.phone, ''), '\\D', '', 'g')) >= 10 OR COALESCE(i.email, '') LIKE '%@%')::int AS reachable,
           count(*) FILTER (WHERE st.invited_at IS NOT NULL)::int AS invited,
           count(*) FILTER (WHERE st.first_login_at IS NOT NULL)::int AS ever_in,
           count(*) FILTER (WHERE st.last_login_at >= now() - interval '30 days')::int AS in30
      FROM investors i
      LEFT JOIN users u ON u.id = i.rm_id
      LEFT JOIN client_portal_status st ON st.tenant_id = i.tenant_id AND st.investor_id = i.id
     WHERE i.tenant_id = ${tenantId}::uuid AND ${aliveClient("i")}
     GROUP BY i.rm_id, u.name
     ORDER BY count(*) DESC`);
  const rows = rowsOf<{ rm_id: string | null; rm_name: string; clients: Num; reachable: Num; invited: Num; ever_in: Num; in30: Num }>(r).map((x) => ({
    rmId: x.rm_id ?? null, rmName: x.rm_name, clients: Number(x.clients), reachable: Number(x.reachable),
    invited: Number(x.invited), everIn: Number(x.ever_in), in30: Number(x.in30),
  }));
  const total = rows.reduce<AdoptionRow>((t, x) => ({
    rmId: null, rmName: "All", clients: t.clients + x.clients, reachable: t.reachable + x.reachable,
    invited: t.invited + x.invited, everIn: t.everIn + x.everIn, in30: t.in30 + x.in30,
  }), { rmId: null, rmName: "All", clients: 0, reachable: 0, invited: 0, everIn: 0, in30: 0 });
  return { rows, total };
}
