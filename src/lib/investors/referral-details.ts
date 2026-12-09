/**
 * Referrals and Referred By — the detailed version (2026-12-09, Akshar Invest;
 * switch `referralDetails`, migration 0332).
 *
 * A referral (the list of people this client referred, `investors.referrals`) shows
 * each person's PAN and mobile read from THEIR CRM record, never copied, with a link
 * to their profile. "Referred By" adds the person's PAN and mobile, the relationship
 * and whether they are a client: a client is the link alone (their details are read
 * from their record); someone who is not a client is typed in, and what was typed is
 * kept in `referred_by_pan` / `referred_by_mobile`.
 *
 * Every PAN here is masked (lib/investors/pan-display.ts) and withheld from anyone
 * whose licence hides PAN; a mobile likewise. A person outside the viewer's access
 * shows no details.
 */

import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { investorScopeSql } from "@/lib/investors/access";
import { leadScopeSql } from "@/lib/leads/access";
import { displayPan } from "@/lib/investors/pan-display";
import { REFERRAL_RELATIONS } from "@/lib/investors/referral-relations";

export const REFERRAL_DETAILS_FLAG = "referralDetails";

export async function referralDetailsEnabled(session: { tenantId: string; roles: string[] }): Promise<boolean> {
  const license = await loadTenantLicense(session.tenantId, session.roles);
  return license.featureFlags?.[REFERRAL_DETAILS_FLAG] === true;
}

/** What the client edit adds to its body; read by the route only for a firm with the switch. */
export const ReferredByDetailsShape = {
  referredByRelation: z.enum(REFERRAL_RELATIONS).nullable().optional(),
  referredByPan: z.string().trim().regex(/^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/, "Enter a valid PAN, such as ABCDE1234F.").nullable().optional(),
  referredByMobile: z
    .string()
    .trim()
    .max(20)
    .refine((s) => s === "" || (/^\+?[0-9 ()-]+$/.test(s) && /^\d{7,15}$/.test(s.replace(/\D/g, ""))), "Enter a valid mobile number (7 to 15 digits).")
    .nullable()
    .optional(),
};

export type ReferredByDetailsBody = {
  referredByRelation?: string | null;
  referredByPan?: string | null;
  referredByMobile?: string | null;
};

type CorePatch = { referredByInvestorId: string | null; referralClientName: string | null } | null;

/**
 * The detail columns to write. A referrer who is a client takes their PAN and mobile from
 * their own record, so nothing typed is kept; a referrer taken off clears all three.
 */
export function referredByDetailsPatch(body: ReferredByDetailsBody, core: CorePatch) {
  const out: { referredByRelation?: string | null; referredByPan?: string | null; referredByMobile?: string | null } = {};
  const clean = (v: string | null | undefined) => (v ?? "").trim() || null;
  if (body.referredByRelation !== undefined) out.referredByRelation = clean(body.referredByRelation);
  if (body.referredByPan !== undefined) out.referredByPan = clean(body.referredByPan)?.toUpperCase() ?? null;
  if (body.referredByMobile !== undefined) out.referredByMobile = clean(body.referredByMobile);
  if (core?.referredByInvestorId) {
    out.referredByPan = null;
    out.referredByMobile = null;
  } else if (core && !core.referralClientName) {
    out.referredByRelation = null;
    out.referredByPan = null;
    out.referredByMobile = null;
  }
  return out;
}

export type PersonDetails = { pan: string | null; mobile: string | null };

/**
 * PAN (masked) and mobile of the clients and leads a page names, by id. A record the viewer
 * may not open is simply absent, and a field their licence hides is null.
 */
export async function loadPeopleDetails(
  tx: Tx,
  session: SessionUser,
  ids: { clients: string[]; leads: string[] },
  show: { pan: boolean; phone: boolean },
): Promise<Record<string, PersonDetails>> {
  const out: Record<string, PersonDetails> = {};
  const uuids = (xs: string[]) => Array.from(new Set(xs)).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 100);
  const clients = uuids(ids.clients);
  const leads = uuids(ids.leads);
  const list = (xs: string[]) => sql.join(xs.map((x) => sql`${x}::uuid`), sql`, `);
  if (clients.length) {
    const scope = await investorScopeSql(tx, session, "i");
    const rows = (await tx.execute(sql`
      SELECT i.id, i.pan, i.phone FROM investors i
       WHERE i.tenant_id = ${session.tenantId}::uuid AND i.id IN (${list(clients)}) AND ${scope}
    `)).rows as Array<{ id: string; pan: string | null; phone: string | null }>;
    for (const r of rows) out[r.id] = { pan: show.pan ? displayPan(r.pan) : null, mobile: show.phone ? r.phone || null : null };
  }
  if (leads.length) {
    const rows = (await tx.execute(sql`
      SELECT leads.id, leads.pan, leads.phone FROM leads
       WHERE leads.tenant_id = ${session.tenantId}::uuid AND leads.id IN (${list(leads)}) AND ${leadScopeSql(session, "leads")}
    `)).rows as Array<{ id: string; pan: string | null; phone: string | null }>;
    for (const r of rows) out[r.id] = { pan: show.pan ? displayPan(r.pan) : null, mobile: show.phone ? r.phone || null : null };
  }
  return out;
}
