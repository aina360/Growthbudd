/**
 * Who referred a client: `investors.referred_by_investor_id` (migration 0323), with the
 * referrer's name kept beside it in `referral_client_name` (what filters, reports and the
 * client master print). Someone who is not a client is a name alone, with no link.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { loadViewableInvestor } from "@/lib/investors/access";

export type ReferredByPatch = { referredByInvestorId: string | null; referralClientName: string | null };

/**
 * What a converted lead passes on to its new client. The lead's column has no foreign key, so
 * the referrer is looked up first; one since merged leads to the record that was kept.
 */
export async function referrerFromLead(
  tx: Tx,
  tenantId: string,
  lead: { referredByInvestorId?: string | null; referredByName?: string | null },
): Promise<ReferredByPatch> {
  const typed = lead.referredByName?.trim() || null;
  if (lead.referredByInvestorId) {
    const kept = (await tx.execute(sql`
      SELECT k.id, k.name FROM investors r
        JOIN investors k ON k.id = COALESCE(r.merged_into_id, r.id) AND k.tenant_id = r.tenant_id
       WHERE r.id = ${lead.referredByInvestorId}::uuid AND r.tenant_id = ${tenantId}::uuid
    `)).rows[0] as { id: string; name: string } | undefined;
    if (kept) return { referredByInvestorId: kept.id, referralClientName: kept.name };
  }
  return { referredByInvestorId: null, referralClientName: typed };
}

/**
 * The columns to write when a client's record is edited. Null = the edit does not touch the
 * referrer. A picked client must be one the editor can open.
 */
export async function referredByEdit(
  tx: Tx,
  session: SessionUser,
  investorId: string,
  current: string | null,
  body: { referredByInvestorId?: string | null; referralClientName?: string | null },
): Promise<ReferredByPatch | "self" | "not_found" | null> {
  if (body.referredByInvestorId === undefined && body.referralClientName === undefined) return null;
  const picked = body.referredByInvestorId ?? null;
  if (!picked) return { referredByInvestorId: null, referralClientName: body.referralClientName?.trim() || null };
  if (picked === investorId) return "self";
  if (picked === current) return null;
  const referrer = await loadViewableInvestor(tx, session, picked);
  return referrer ? { referredByInvestorId: referrer.id, referralClientName: referrer.name } : "not_found";
}

/**
 * A corrected referrer moves on the lead the client came from too, so the person named before
 * no longer lists them under Referrals. A lead that named nobody is left as it was.
 */
export async function moveReferrerOnSourceLeads(tx: Tx, tenantId: string, investorId: string, to: ReferredByPatch): Promise<void> {
  await tx.execute(sql`
    UPDATE leads
       SET referred_by_investor_id = ${to.referredByInvestorId}::uuid,
           referred_by_name = ${to.referralClientName},
           updated_at = now()
     WHERE tenant_id = ${tenantId}::uuid AND converted_investor_id = ${investorId}::uuid
       AND referred_by_investor_id IS NOT NULL
       AND referred_by_investor_id IS DISTINCT FROM ${to.referredByInvestorId}::uuid
  `);
}

/** The client who referred this one. `removed` = in the Trash, so it cannot be opened. */
export type Referrer = { id: string; name: string; removed: boolean };

export async function loadReferrer(tx: Tx, tenantId: string, referrerId: string | null | undefined): Promise<Referrer | null> {
  if (!referrerId) return null;
  const row = (await tx.execute(sql`
    SELECT id, name, deleted_at IS NOT NULL AS removed
      FROM investors WHERE id = ${referrerId}::uuid AND tenant_id = ${tenantId}::uuid
  `)).rows[0] as Referrer | undefined;
  return row ?? null;
}

/** Clients mapped to this referrer on their own record, not already listed through a referred lead. */
export async function loadDirectReferrals(tx: Tx, tenantId: string, referrerId: string) {
  const rows = (await tx.execute(sql`
    SELECT i.id, i.name, i.aum::numeric AS aum FROM investors i
     WHERE i.tenant_id = ${tenantId}::uuid AND i.referred_by_investor_id = ${referrerId}::uuid
       AND i.deleted_at IS NULL AND i.merged_into_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM leads l
                        WHERE l.tenant_id = i.tenant_id AND l.referred_by_investor_id = ${referrerId}::uuid
                          AND l.converted_investor_id = i.id)
     ORDER BY i.name LIMIT 50
  `)).rows as Array<{ id: string; name: string; aum: string | null }>;
  return rows.map((r) => ({ id: r.id, name: r.name, aum: r.aum != null ? Number(r.aum) : null }));
}

type ManualReferral = { kind?: string; refId?: string };

const clientRefIds = (list: unknown, self: string): string[] =>
  Array.from(new Set(
    (Array.isArray(list) ? (list as ManualReferral[]) : [])
      .filter((r) => r?.kind === "client" && typeof r.refId === "string" && r.refId !== self)
      .map((r) => r.refId as string),
  ));

/**
 * A client picked in someone's Referrals list is referred BY that someone: the other record's
 * "Referred By" is set, so opening them shows who sent them. Only a blank "Referred By" is
 * filled (a referrer already recorded — by a lead, an import or a person — is never replaced),
 * and only for a client the editor can open. A client taken OFF the list loses the link only
 * while it still points here.
 */
export async function syncReferralLinks(
  tx: Tx,
  session: SessionUser,
  referrer: { id: string; name: string },
  before: unknown,
  after: unknown,
): Promise<void> {
  const was = clientRefIds(before, referrer.id);
  const now = clientRefIds(after, referrer.id);
  for (const id of now) {
    const target = await loadViewableInvestor(tx, session, id);
    if (!target) continue;
    await tx.execute(sql`
      UPDATE investors
         SET referred_by_investor_id = ${referrer.id}::uuid, referral_client_name = ${referrer.name}, updated_at = now()
       WHERE id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid AND referred_by_investor_id IS NULL
    `);
  }
  for (const id of was.filter((w) => !now.includes(w))) {
    await tx.execute(sql`
      UPDATE investors
         SET referred_by_investor_id = NULL, referral_client_name = NULL, updated_at = now()
       WHERE id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid AND referred_by_investor_id = ${referrer.id}::uuid
    `);
  }
}
