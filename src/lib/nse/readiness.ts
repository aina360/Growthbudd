/**
 * Whether clients can transact on NSE — read from CLIENT_DETAIL_REPORT and
 * kept in nse_client_status (migration 0403), one row per client code.
 * NSE is called outside any DB transaction; account numbers are masked by
 * readClientFacts before anything is written.
 */
import { and, eq, sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { investors } from "@/db/schema/investors";
import { nseClientStatus } from "@/db/schema/nse";
import { getNseCredentials } from "@/lib/kyc/credentials";
import { nsePost } from "@/lib/kyc/nse-client";
import { clientDetailPayload, indiaTodayIso, NSE_PATHS, readReport } from "./payloads";
import { readClientFacts, uccActive, type ClientFacts } from "./readiness-core";
import { callError, type Fail } from "./service";

const SYS = { roles: ["system"] };
const BATCH = 50;

export type ClientStatusRow = typeof nseClientStatus.$inferSelect;

/** Ask NSE about these client codes and keep the answers. Codes NSE has no row for are left alone. */
export async function refreshClientStatuses(tenantId: string, codes: string[]): Promise<{ ok: true; found: number } | Fail> {
  const all = [...new Set(codes.map((c) => c.trim()).filter(Boolean))];
  if (!all.length) return { ok: true, found: 0 };
  const creds = await withTenant(tenantId, (tx) => getNseCredentials(tx, tenantId), SYS);
  if (!creds) return { ok: false, error: "Connect NSE MF Invest first (Settings → Integrations).", status: 400 };
  let found = 0;
  for (let i = 0; i < all.length; i += BATCH) {
    const batch = all.slice(i, i + BATCH);
    const r = await nsePost(creds, NSE_PATHS.clientDetail, clientDetailPayload(batch, indiaTodayIso()), 60_000);
    if (!r.ok) return { ok: false, error: callError(r) };
    const rep = readReport(r.body);
    if (!rep.ok) return { ok: false, error: rep.error };
    const facts = new Map<string, ClientFacts>();
    for (const row of rep.rows) {
      const code = String(row.client_code ?? row["client_code "] ?? "").trim();
      if (batch.includes(code)) facts.set(code, readClientFacts(row));
    }
    if (!facts.size) continue;
    await withTenant(
      tenantId,
      async (tx) => {
        const now = new Date();
        for (const [code, f] of facts) {
          const [inv] = await tx.select({ id: investors.id }).from(investors).where(and(eq(investors.tenantId, tenantId), eq(investors.nseUccCode, code))).limit(1);
          const set = { investorId: inv?.id ?? null, uccStatus: f.uccStatus, facts: f, checkedAt: now, updatedAt: now };
          await tx
            .insert(nseClientStatus)
            .values({ tenantId, clientCode: code, ...set })
            .onConflictDoUpdate({ target: [nseClientStatus.tenantId, nseClientStatus.clientCode], set });
          found++;
        }
      },
      SYS
    );
  }
  return { ok: true, found };
}

/**
 * The status sync's share: clients with an order in the last 30 days or
 * registered in the last 30, not yet active on NSE, asked at most every 6 hours.
 */
export async function refreshWaitingClients(tenantId: string): Promise<number> {
  const codes = await withTenant(
    tenantId,
    async (tx) => {
      const r = await tx.execute(sql`
        SELECT c.code FROM (
          SELECT client_code AS code FROM nse_ucc_registrations WHERE tenant_id = ${tenantId}::uuid AND created_at > now() - interval '30 days' AND client_code IS NOT NULL
          UNION
          SELECT client_code FROM nse_orders WHERE tenant_id = ${tenantId}::uuid AND created_at > now() - interval '30 days'
        ) c
        LEFT JOIN nse_client_status s ON s.tenant_id = ${tenantId}::uuid AND s.client_code = c.code
        WHERE c.code <> '' AND (s.id IS NULL OR (COALESCE(upper(btrim(s.ucc_status)), '') <> 'ACTIVE' AND s.checked_at < now() - interval '6 hours'))
        ORDER BY s.checked_at NULLS FIRST LIMIT 200`);
      return (r.rows as Array<{ code: string }>).map((x) => x.code);
    },
    SYS
  );
  const r = await refreshClientStatuses(tenantId, codes);
  return r.ok ? r.found : 0;
}

export { uccActive };
