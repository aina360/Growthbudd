/**
 * "Add as a new lead" from a referral (2026-12-18, the firm's request).
 *
 * A person typed under Referrals who is not in the CRM can be marked to become a
 * LEAD when the referrals are saved: source Referral, referred by this client,
 * given to the client's RM where the person saving may assign leads. The referral
 * is then followed up instead of sitting as a note. The lead is made by
 * POST /api/leads, exactly as the New lead form makes one (assignment rules,
 * score, the lead.created event, audit).
 *
 * Before that, the New lead form's duplicate check runs on the typed mobile and
 * email: a lead or client the viewer can see is LINKED instead of created twice,
 * and a client outside the viewer's book is left as a typed name. Each referral
 * carries its own idempotency key, so a second save never makes a second lead.
 * Client-side helpers: the add-client form and the client page call them.
 */

import type { Referral } from "@/lib/investors/referral";

/** A referral as the editor holds it: `addAsLead` until the save turns it into a lead. */
export type ReferralDraft = Referral & { addAsLead?: boolean; leadKey?: string };

export function newLeadKey(): string {
  return `ref-${crypto.randomUUID().replace(/-/g, "")}`;
}

/** What is stored: the editor's own flags taken off. */
export function toReferral(r: ReferralDraft): Referral {
  const { addAsLead: _addAsLead, leadKey: _leadKey, ...rest } = r;
  return rest;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type ReferralLeadsResult = {
  referrals: Referral[];
  /** Names made into new leads. */
  added: string[];
  /** Names that turned out to be a lead or client already, and were linked. */
  linked: string[];
  /** "Name: why" for each one left as a typed name. */
  failed: string[];
};

export async function addReferralLeads(
  drafts: ReferralDraft[],
  referrer: { id: string; name: string; rmId?: string | null },
): Promise<ReferralLeadsResult> {
  const out: ReferralLeadsResult = { referrals: [], added: [], linked: [], failed: [] };
  for (const d of drafts) {
    const name = (d.name ?? "").trim();
    if (!d.addAsLead || d.refId || name.length < 2) {
      out.referrals.push(toReferral(d));
      continue;
    }
    const mobile = (d.mobile ?? "").trim() || undefined;
    const email = (d.email ?? "").trim();
    try {
      // Already in the CRM under that mobile or email? Link, don't duplicate.
      if (mobile || email) {
        const r = await fetch("/api/leads/check-duplicate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ phone: mobile, email: email || undefined }),
        });
        const j = r.ok ? await r.json().catch(() => ({})) : {};
        const lead = (j.matches ?? []).find((m: { id?: string }) => m.id);
        const client = (j.clients ?? []).find((c: { id?: string }) => c.id);
        // Linked to someone who exists: the referral carries their name, not the one typed.
        if (client && client.id !== referrer.id) {
          out.referrals.push({ ...toReferral(d), name: client.name || name, kind: "client", refId: client.id });
          out.linked.push(client.name || name);
          continue;
        }
        if (lead) {
          out.referrals.push({ ...toReferral(d), name: lead.name || name, kind: "lead", refId: lead.id });
          out.linked.push(lead.name || name);
          continue;
        }
        if ((j.clients ?? []).some((c: { outsideBook?: boolean }) => c.outsideBook)) {
          out.referrals.push(toReferral(d));
          out.failed.push(`${name}: already a client of the firm`);
          continue;
        }
      }
      const create = async (ownerId: string | undefined, key: string) =>
        fetch("/api/leads", {
          method: "POST",
          headers: { "content-type": "application/json", "idempotency-key": key },
          body: JSON.stringify({
            name,
            phone: mobile,
            email: EMAIL.test(email) ? email : undefined,
            source: "referral",
            referredByInvestorId: referrer.id,
            referredByName: referrer.name,
            ownerId,
            notes: (d.note ?? "").trim() || undefined,
          }),
        });
      const key = d.leadKey ?? newLeadKey();
      let res = await create(referrer.rmId ?? undefined, key);
      // The client's RM may have left; the firm's own assignment then decides.
      if (!res.ok && res.status === 400 && referrer.rmId) res = await create(undefined, `${key}-x`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.id) {
        out.referrals.push(toReferral(d));
        out.failed.push(`${name}: ${j.error ?? `could not add (${res.status})`}`);
        continue;
      }
      out.referrals.push({ ...toReferral(d), kind: "lead", refId: j.id });
      out.added.push(name);
    } catch {
      out.referrals.push(toReferral(d));
      out.failed.push(`${name}: network error`);
    }
  }
  // A typed person who turned out to be someone already listed is listed once.
  const seen = new Set<string>();
  out.referrals = out.referrals.filter((r) => {
    if (!r.refId) return true;
    if (seen.has(r.refId)) return false;
    seen.add(r.refId);
    return true;
  });
  return out;
}
