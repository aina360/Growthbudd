/**
 * WCA CRM → Aina: clients, agencies, policies and claims in one transaction
 * (2026-12-30). A preview and an import are the same code; a preview rolls back.
 *
 * Nothing is sent and nothing fires at import time: no event, no notification.
 * Every row keeps its WCA id (details.wcaId), so a second run — the cut-over
 * day — adds only what is new and brings forward what WCA changed. A row a
 * person has edited in Aina since (updated_at moved) is left as they made it,
 * except whose it is: a policy or claim that stands under another client than
 * the file says moves to the right one. WCA had joined people who share an
 * email or a mobile (2027-01-01); no screen can change a policy's client.
 *
 * A client in the Trash who has insurance in WCA is restored, not added again
 * (2026-12-30). Only once: someone moved to the Trash after an import stays there.
 *
 * Two marks on a client row (2027-01-02): `own_record` = this client stands by
 * itself though another carries the same PAN, and its policies move to it
 * (findOwnRecord); `bring` = comes across with no insurance too, as its owner's.
 */

import { sql } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import type { Tx } from "@/db/client";
import { withTenant } from "@/db/client";
import { recordAudit } from "@/lib/audit";
import { auditLog, insuranceAgencies, insuranceClaims, insurancePolicies, investors } from "@/db/schema";
import { LINE_LABEL } from "@/lib/insurance/book";
import { lineOfType, parseLine } from "@/lib/insurance/line-filter";
import { healthFields } from "@/lib/investors/health";
import { giveWaitingWork, ownerKey, waitForOwners, type WaitingOwner } from "../waiting-owners";
import { nameKey } from "../zoho/values";
import { cleanPan, personKey, mapWcaClaim, mapWcaPolicy, findOwnRecord, findWcaClients, renewedIds, wcaPolicyType, wcaPremium, type AinaClient, type WcaExport, type WcaRow } from "./map";

export type WcaActor = { tenantId: string; userId: string; branchId: string | null; roles: string[] };
/** `moved`: already here, now under the client the file names. */
type Line = { total: number; created: number; updated: number; moved: number; already: number; keptAsEdited: number; skipped: number };
const line = (total: number): Line => ({ total, created: 0, updated: 0, moved: 0, already: 0, keptAsEdited: 0, skipped: 0 });

export type WcaResult = {
  dryRun: boolean;
  exportedAt: string;
  clients: { total: number; matched: number; restored: number; created: number; left: number; how: Array<{ label: string; count: number }> };
  /** Clients brought back from the Trash, and what they were recognised by. */
  restored: Array<{ name: string; how: string; policies: number; claims: number }>;
  /** Clients no Aina client could be found for with certainty, and why. */
  unmatched: Array<{ name: string; why: string; policies: number; claims: number; created: boolean }>;
  /** Clients marked as standing by themselves, and whose record held their insurance until now. */
  separated: Array<{ name: string; from: string; policies: number; claims: number; isNew: boolean }>;
  /** Clients marked to come across without insurance, and what becomes of them. */
  brought: Array<{ name: string; as: string; state: "new" | "trash" | "here"; rm: string | null }>;
  agencies: Line;
  policies: Line & { premium: { wca: number; aina: number; skipped: number }; byStatus: Array<{ label: string; count: number }>; byType: Array<{ label: string; count: number }> };
  /** Personal Lines / Commercial Lines (lib/insurance/book.ts), as they will stand in Aina. */
  lines: Array<{ label: string; policies: number; premium: number; claims: number; claimed: number }>;
  claims: Line & { claimed: { wca: number; aina: number; skipped: number }; settled: { wca: number; aina: number; skipped: number }; byStatus: Array<{ label: string; count: number }>; unclear: number; noClient: number };
  owners: Array<{ name: string; policies: number; user: string | null }>;
  skipped: Array<{ kind: "policy" | "claim"; ref: string; who: string; why: string }>;
  notes: string[];
};

type Move = { id: string; from: string | null; to: AinaClient };

class Rollback extends Error {
  constructor(public result: WcaResult) {
    super("dry run");
  }
}

const str = (v: unknown) => (v == null ? "" : String(v).replace(/\u00c2\u00a0/g, " ").trim());
const istToday = (now: Date) => new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const numberKey = (v: string | null) => (v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const tallyList = (m: Map<string, number>) => [...m].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
/** One text for one content, whatever order jsonb gives the keys back in. */
const same = (o: Record<string, unknown> | null): string => JSON.stringify(Object.entries(o ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const money = (n: number) => Math.round(n * 100) / 100;
/** Postgres binds at most 65,535 values in one statement. */
const CHUNK = 500;

export async function importWca(
  actor: WcaActor,
  data: WcaExport,
  opts: { dryRun: boolean; createClients: boolean; now?: Date },
): Promise<WcaResult> {
  const now = opts.now ?? new Date();
  const today = istToday(now);
  const T = actor.tenantId;

  const run = async (tx: Tx): Promise<WcaResult> => {
    const users = (await tx.execute(sql`
      SELECT id, name, branch_id FROM users WHERE tenant_id = ${T}::uuid AND status <> 'offboarded'
    `)).rows as Array<{ id: string; name: string; branch_id: string | null }>;
    const userByName = new Map(users.map((u) => [ownerKey(u.name), u]));

    // ── Clients ─────────────────────────────────────────────────────
    const everyone = (await tx.execute(sql`
      SELECT id, name, pan, phone, email, dob::text AS dob, rm_id, branch_id, custom_fields->>'cf_zoho_record_id' AS zoho, deleted_at IS NOT NULL AS trashed FROM investors
       WHERE tenant_id = ${T}::uuid AND merged_into_id IS NULL
    `)).rows as Array<AinaClient & { trashed: boolean }>;
    const aina: AinaClient[] = everyone.filter((c) => !c.trashed);
    // Whose insurance an earlier import already brought.
    const importedBefore = new Set(((await tx.execute(sql`
      SELECT investor_id::text AS id FROM insurance_policies WHERE tenant_id = ${T}::uuid AND details ? 'wcaId'
      UNION SELECT investor_id::text FROM insurance_claims WHERE tenant_id = ${T}::uuid AND details ? 'wcaId' AND investor_id IS NOT NULL
    `)).rows as Array<{ id: string }>).map((r) => r.id));
    const matches = findWcaClients(data.clients, aina, everyone.filter((c) => c.trashed));
    const back = new Map<string, { client: AinaClient; how: string; policies: number; claims: number }>();
    let restoredRows = 0;
    const whyLeft = new Map<string, string>();
    const clientOf = new Map<string, AinaClient>();
    const clientOfNew = new Map<string, AinaClient>();
    const how = new Map<string, number>();
    const held = (rows: WcaRow[], id: string) => rows.filter((r) => str(r.client_id) === id).length;
    const unmatched: WcaResult["unmatched"] = [];
    const newClients: Array<typeof investors.$inferInsert> = [];
    const waiting: WaitingOwner[] = [];
    const yes = (v: unknown) => str(v).toLowerCase() === "yes";
    const nameOf = new Map(everyone.map((c) => [c.id, c.name]));
    const rmName = new Map(users.map((u) => [u.id, u.name]));
    const trashedOnes = everyone.filter((c) => c.trashed);
    const ownIds = new Map<string, { name: string; isNew: boolean }>();
    const brought: WcaResult["brought"] = [];
    const ownerOfBrought: Array<{ id: string; rm: string }> = [];
    for (const w of data.clients) {
      const id = str(w.id), own = yes(w.own_record), bring = yes(w.bring);
      const m = own ? findOwnRecord(w, aina, trashedOnes) : matches.get(id)!;
      if (own && "client" in m) ownIds.set(m.client.id, { name: m.client.name, isNew: false });
      if (bring && "client" in m) {
        const rm = m.trashed ? userByName.get(ownerKey(w.owner))?.id : undefined;
        brought.push({ name: str(w.client_name), as: m.client.name, state: m.trashed ? "trash" : "here", rm: rmName.get(rm ?? m.client.rm_id ?? "") ?? null });
        if (rm && rm !== m.client.rm_id) ownerOfBrought.push({ id: m.client.id, rm });
      }
      if ("client" in m && !m.trashed) {
        clientOf.set(id, m.client);
        bump(how, m.how);
        continue;
      }
      const policies = held(data.policies, id), claims = held(data.claims, id);
      if ("client" in m) {
        const stays = importedBefore.has(m.client.id) ? "moved to the Trash after an import" : policies + claims || bring ? null : "in the Trash, no insurance";
        if (stays) {
          unmatched.push({ name: str(w.client_name) || `Client ${id}`, why: stays, policies, claims, created: false });
          whyLeft.set(id, stays);
          continue;
        }
        const had = back.get(m.client.id);
        back.set(m.client.id, { client: m.client, how: had?.how ?? m.how, policies: policies + (had?.policies ?? 0), claims: claims + (had?.claims ?? 0) });
        clientOf.set(id, m.client);
        restoredRows++;
        continue;
      }
      // Someone with nothing in insurance has no reason to come across.
      const create = opts.createClients && m.why === "not in Aina" && (bring || policies + claims > 0);
      unmatched.push({ name: str(w.client_name) || `Client ${id}`, why: m.why, policies, claims, created: create });
      if (!create) { whyLeft.set(id, m.why); continue; }
      const owner = userByName.get(ownerKey(w.owner));
      const pan = cleanPan(w.pan_no);
      const made: AinaClient = {
        id: uuid(), name: str(w.client_name).replace(/\s+/g, " "), pan: pan || null, phone: str(w.mobile) || null, email: str(w.email).toLowerCase() || null,
        dob: /^\d{4}-\d{2}-\d{2}/.test(str(w.dob)) ? str(w.dob).slice(0, 10) : null, rm_id: owner?.id ?? actor.userId, branch_id: owner?.branch_id ?? actor.branchId,
      };
      clientOf.set(id, made);
      clientOfNew.set(made.id, made);
      if (own) ownIds.set(made.id, { name: made.name, isNew: true });
      if (bring) brought.push({ name: made.name, as: made.name, state: "new", rm: rmName.get(made.rm_id ?? "") ?? null });
      const type = str(w.client_type) || (pan && CATEGORY[pan[3]]) || null, zoho = str(w.zoho_id);
      waiting.push({ type: "client", id: made.id, owner: str(w.owner), heldBy: made.rm_id });
      newClients.push({
        id: made.id, tenantId: T, branchId: made.branch_id, rmId: made.rm_id, name: made.name,
        // PAN is optional in the database (migration 0129) though the Drizzle type says NOT NULL.
        pan: (made.pan ?? sql`NULL`) as string,
        dedupPan: false,
        email: made.email, phone: made.phone, whatsappPhone: made.phone, dob: made.dob,
        address: str(w.address) || str(w.city)
          ? { line1: str(w.address) || undefined, city: str(w.city) || undefined, state: str(w.state) || undefined, pincode: str(w.pincode) || undefined, country: str(w.country) || "India" }
          : null,
        ...(type ? { investorCategory: type as typeof investors.$inferInsert["investorCategory"] } : {}),
        // What a later Zoho or WCA import knows them by.
        ...(zoho ? { customFields: { cf_zoho_record_id: zoho } } : {}),
        notes: ["Client brought in from WCA CRM (insurance).", str(w.note)].filter(Boolean).join(" "),
        kycStatus: "pending", status: "active",
        ...healthFields({ status: "active", kycStatus: "pending" }, now),
      });
    }
    for (let i = 0; i < newClients.length; i += CHUNK) await tx.insert(investors).values(newClients.slice(i, i + CHUNK));

    const backIds = [...back.keys()];
    for (let i = 0; i < backIds.length; i += CHUNK) {
      const ids = backIds.slice(i, i + CHUNK);
      await tx.execute(sql`
        UPDATE investors SET deleted_at = NULL, deleted_by = NULL, updated_at = now()
         WHERE tenant_id = ${T}::uuid AND id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND merged_into_id IS NULL
      `);
      await tx.insert(auditLog).values(ids.map((id) => ({
        id: uuid(), tenantId: T, actorUserId: actor.userId, actorType: "user" as const, action: "investor.restore", entityType: "investor", entityId: id,
        after: { name: back.get(id)!.client.name, reason: back.get(id)!.policies + back.get(id)!.claims ? "insurance_in_wca" : "insurance_team_client", matchedBy: back.get(id)!.how },
      })));
    }

    // Back with no insurance: only their RM sees them, so they come to the person who looks after them.
    for (const b of ownerOfBrought) {
      await tx.execute(sql`UPDATE investors SET rm_id = ${b.rm}::uuid, updated_at = now() WHERE id = ${b.id}::uuid AND tenant_id = ${T}::uuid`);
      await recordAudit(tx, { tenantId: T, actorUserId: actor.userId, action: "investor.update", entityType: "investor", entityId: b.id, before: { rmId: everyone.find((c) => c.id === b.id)?.rm_id ?? null }, after: { rmId: b.rm, reason: "insurance_team_client" } });
    }

    // WCA left some policies and claims without a client: the insured's name decides, when only one client has it.
    const byName = new Map<string, AinaClient | null>();
    for (const c of [...aina, ...[...back.values()].map((b) => b.client), ...newClients.map((n) => clientOfNew.get(n.id!)!)]) {
      const k = personKey(c.name);
      byName.set(k, byName.has(k) ? null : c);
    }
    const named = (v: unknown) => (personKey(v).includes(" ") ? byName.get(personKey(v)) ?? undefined : undefined);

    // ── Agencies ────────────────────────────────────────────────────
    const agencies = line(data.agencies?.length ?? 0);
    const haveAgency = new Set(((await tx.execute(sql`SELECT agency_name FROM insurance_agencies WHERE tenant_id = ${T}::uuid`)).rows as Array<{ agency_name: string }>).map((a) => nameKey(a.agency_name)));
    for (const a of data.agencies ?? []) {
      const name = str(a.agency_name);
      if (!name) { agencies.skipped++; continue; }
      if (haveAgency.has(nameKey(name))) { agencies.already++; continue; }
      haveAgency.add(nameKey(name));
      const type = str(a.type).toLowerCase();
      await tx.insert(insuranceAgencies).values({
        tenantId: T, agencyName: name, contactNo: str(a.mobile) || null, email: str(a.email) || null,
        segment: /both/.test(type) ? "both" : /life|^li$/.test(type) ? "life" : /general|^gi$/.test(type) ? "general" : null,
        remarks: [str(a.contact_person), str(a.city)].filter(Boolean).join(", ") || null, createdBy: actor.userId,
      });
      agencies.created++;
    }

    /** Puts rows under the right client; one still held by the old client's RM goes to the new one's. */
    const moves = { insurance_policies: [] as Move[], insurance_claims: [] as Move[] };
    const moveAll = async (table: "insurance_policies" | "insurance_claims") => {
      const list = moves[table], t = sql.raw(table), held = sql.raw(table === "insurance_policies" ? "sold_by_user_id" : "rm_id"), type = table === "insurance_policies" ? "policy" : "claim";
      const who = table === "insurance_claims" ? sql`, proposer_name = m.name, email = m.email, phone = m.phone` : sql``;
      for (let i = 0; i < list.length; i += CHUNK) {
        const rows = JSON.stringify(list.slice(i, i + CHUNK).map((m) => ({ id: m.id, to: m.to.id, branch: m.to.branch_id, rm: m.to.rm_id, name: m.to.name, email: m.to.email, phone: m.to.phone })));
        const given = sql`jsonb_to_recordset(${rows}::jsonb) AS m(id uuid, "to" uuid, branch uuid, rm uuid, name text, email text, phone text)`;
        // Waiting for an owner with no login yet: held by the client's RM until then.
        await tx.execute(sql`
          WITH w AS (
            UPDATE waiting_owners w SET held_by = m.rm FROM ${given}, ${t} r
             WHERE w.tenant_id = ${T}::uuid AND w.record_type = ${type} AND w.record_id = m.id AND w.settled_at IS NULL
               AND r.id = m.id AND r.tenant_id = w.tenant_id AND r.${held} IS NOT DISTINCT FROM w.held_by
            RETURNING w.record_id)
          UPDATE ${t} r SET ${held} = m.rm FROM ${given} WHERE r.id = m.id AND r.tenant_id = ${T}::uuid AND r.id IN (SELECT record_id FROM w)`);
        await tx.execute(sql`UPDATE ${t} r SET investor_id = m."to", branch_id = COALESCE(m.branch, r.branch_id)${who} FROM ${given} WHERE r.id = m.id AND r.tenant_id = ${T}::uuid`);
        if (type === "policy") await tx.execute(sql`UPDATE insurance_commission_entries e SET investor_id = m."to" FROM ${given} WHERE e.policy_id = m.id AND e.tenant_id = ${T}::uuid AND e.investor_id IS NOT NULL`);
        await tx.insert(auditLog).values(list.slice(i, i + CHUNK).map((m) => ({
          id: uuid(), tenantId: T, actorUserId: actor.userId, actorType: "user" as const, action: `insurance.${type}_client_corrected`, entityType: `insurance_${type}`, entityId: m.id,
          before: { investorId: m.from }, after: { investorId: m.to.id },
        })));
      }
    };

    // ── Policies ────────────────────────────────────────────────────
    const skipped: WcaResult["skipped"] = [];
    const policies = line(data.policies.length);
    const premium = { wca: 0, aina: 0, skipped: 0 };
    const pStatus = new Map<string, number>(), pType = new Map<string, number>(), pOwner = new Map<string, number>();
    const have = (await tx.execute(sql`
      SELECT id, details->>'wcaId' AS wca, investor_id, policy_number, status, lapse_reason, next_premium_due_date::text AS due,
             annual_premium::float8 AS premium, details, remarks, (updated_at = created_at) AS untouched
        FROM insurance_policies WHERE tenant_id = ${T}::uuid
    `)).rows as Array<{ id: string; wca: string | null; investor_id: string; policy_number: string | null; status: string; lapse_reason: string | null; due: string | null; premium: number | null; details: Record<string, unknown> | null; remarks: string | null; untouched: boolean }>;
    const haveByWca = new Map(have.filter((h) => h.wca).map((h) => [h.wca!, h]));
    const haveByNo = new Map(have.filter((h) => !h.wca && h.policy_number).map((h) => [`${h.investor_id}|${numberKey(h.policy_number)}`, h]));
    const policyIdOf = new Map<string, string>();
    const renewed = renewedIds(data.policies);
    const rows: Array<typeof insurancePolicies.$inferInsert> = [];
    const seenNo = new Set<string>();
    const lines = new Map<string, WcaResult["lines"][number]>();
    const lineAt = (key: string) => lines.get(key) ?? lines.set(key, { label: key === "unlinked" ? "No line recorded" : LINE_LABEL[key], policies: 0, premium: 0, claims: 0, claimed: 0 }).get(key)!;
    const typeOf = new Map(data.policies.map((p) => [str(p.id), wcaPolicyType(p.insurance_type, p.insurance_line)]));
    const inLine = (type: string, paid: number) => { const l = lineAt(lineOfType(type) ?? "unclassified"); l.policies++; l.premium += paid; };
    const ends = { known: 0, assumed: 0, none: 0 };
    for (const raw of data.policies) {
      const m = mapWcaPolicy(raw, today, renewed), paid = wcaPremium(raw);
      premium.wca += paid;
      ends[m.end]++;
      const drop = (why: string) => {
        policies.skipped++;
        premium.skipped += paid;
        skipped.push({ kind: "policy", ref: m.policyNumber ?? `WCA policy ${m.wcaId}`, who: m.holder, why });
      };
      const client = m.wcaClientId ? clientOf.get(m.wcaClientId) : named(m.holder);
      if (!client) { const why = whyLeft.get(m.wcaClientId); drop(!m.wcaClientId ? "No client on the policy in WCA" : !why || why === "not in Aina" ? "Client not found in Aina" : `Client: ${why}`); continue; }
      // The same number and period can be two records (one cancelled, one issued again): only a full copy is a repeat.
      const key = [client.id, numberKey(m.policyNumber), m.start, m.due, paid, m.status].join("|");
      const seller = userByName.get(ownerKey(m.owner));
      const values = {
        branchId: client.branch_id, investorId: client.id, policyNumber: m.policyNumber, insurer: m.insurer || "Not recorded", planName: m.planName,
        policyType: m.policyType, sumAssured: m.sumAssured != null ? String(m.sumAssured) : null, ...(m.lives ? { livesCovered: m.lives } : {}),
        annualPremium: m.annualPremium != null ? String(m.annualPremium) : null, premiumFrequency: m.frequency,
        premiumPayingTermYears: m.payingTermYears, policyTermYears: m.termYears, policyStartDate: m.start, riskCoverStartDate: m.start,
        maturityDate: m.maturity, nextPremiumDueDate: m.due, nomineeName: m.nominee?.name ?? null, nomineeRelation: m.nominee?.relation ?? null,
        details: m.details, remarks: m.remarks, lapseReason: m.lapseReason, status: m.status,
        ...(m.notRenewed ? { renewalOutcome: "lost" as const, renewalReason: m.notRenewed } : {}),
        // Business owner: WCA's person when they are a user here, else the client's RM (lib/insurance/book.ts).
        soldByUserId: seller?.id ?? client.rm_id ?? null,
        soldAt: m.start ? new Date(`${m.start}T10:00:00+05:30`) : null,
      };
      const old = haveByWca.get(m.wcaId);
      if (old) {
        policyIdOf.set(m.wcaId, old.id);
        premium.aina += paid;
        seenNo.add(key);
        inLine(m.policyType, paid);
        if (old.investor_id !== client.id) { moves.insurance_policies.push({ id: old.id, from: old.investor_id, to: client }); policies.moved++; }
        if (!old.untouched) { policies.keptAsEdited++; continue; }
        if (old.status === m.status && old.lapse_reason === m.lapseReason && old.due === m.due && old.premium === m.annualPremium
          && old.remarks === m.remarks && same(old.details) === same(m.details)) { policies.already++; continue; }
        await tx.execute(sql`
          UPDATE insurance_policies SET status = ${m.status}, lapse_reason = ${m.lapseReason},
                 renewal_outcome = ${m.notRenewed ? "lost" : null}, renewal_reason = ${m.notRenewed}, next_premium_due_date = ${m.due}::date,
                 annual_premium = ${values.annualPremium}::numeric, details = ${JSON.stringify(m.details)}::jsonb, remarks = ${m.remarks}
           WHERE id = ${old.id}::uuid AND tenant_id = ${T}::uuid
        `);
        policies.updated++;
        continue;
      }
      const theirs = m.policyNumber ? haveByNo.get(`${client.id}|${numberKey(m.policyNumber)}`) : undefined;
      if (theirs) {
        // The firm had already entered this policy in Aina: theirs stays.
        policyIdOf.set(m.wcaId, theirs.id);
        policies.already++;
        premium.aina += paid;
        inLine(m.policyType, paid);
        continue;
      }
      if (m.policyNumber && seenNo.has(key)) { drop("Same policy twice in WCA"); continue; }
      seenNo.add(key);
      const id = uuid();
      policyIdOf.set(m.wcaId, id);
      premium.aina += paid;
      inLine(m.policyType, paid);
      bump(pStatus, m.status);
      bump(pType, m.policyType);
      bump(pOwner, m.owner || "Nobody");
      waiting.push({ type: "policy", id, owner: m.owner, heldBy: values.soldByUserId });
      rows.push({ id, tenantId: T, ...values, lapseAlertedAt: now, createdAt: now, updatedAt: now });
      policies.created++;
    }
    for (let i = 0; i < rows.length; i += CHUNK) await tx.insert(insurancePolicies).values(rows.slice(i, i + CHUNK));
    await moveAll("insurance_policies");

    // ── Claims ──────────────────────────────────────────────────────
    const claims = line(data.claims.length);
    const claimed = { wca: 0, aina: 0, skipped: 0 }, settled = { wca: 0, aina: 0, skipped: 0 };
    const cStatus = new Map<string, number>();
    let unclear = 0, noClient = 0;
    const claimRows: Array<typeof insuranceClaims.$inferInsert> = [];
    const haveClaims = new Map(((await tx.execute(sql`
      SELECT id, investor_id, details->>'wcaId' AS wca, claim_status, claimed_amount::float8 AS claimed, settled_amount::float8 AS settled, settlement_date::text AS settled_on,
             details, comments, (updated_at = created_at) AS untouched
        FROM insurance_claims WHERE tenant_id = ${T}::uuid AND details ? 'wcaId'
    `)).rows as Array<{ id: string; investor_id: string | null; wca: string; claim_status: string; claimed: number; settled: number; settled_on: string | null; details: Record<string, unknown> | null; comments: string | null; untouched: boolean }>).map((c) => [c.wca, c]));
    const clientOfPolicy = new Map(data.policies.map((p) => [str(p.id), str(p.client_id)]));
    for (const raw of data.claims) {
      const m = mapWcaClaim(raw);
      claimed.wca += m.claimed; settled.wca += m.settled;
      claimed.aina += m.claimed; settled.aina += m.settled;
      const l = lineAt(policyIdOf.has(m.wcaPolicyId) ? lineOfType(typeOf.get(m.wcaPolicyId)) ?? "unclassified" : parseLine(str(m.details.line)) ?? "unlinked");
      l.claims++; l.claimed += m.claimed;
      const client = clientOf.get(m.wcaClientId) ?? clientOf.get(clientOfPolicy.get(m.wcaPolicyId) ?? "") ?? named(raw.client_name);
      const values = {
        branchId: client?.branch_id ?? actor.branchId, policyId: policyIdOf.get(m.wcaPolicyId) ?? null, policyNumber: m.policyNumber, insurer: m.insurer || null,
        investorId: client?.id ?? null, proposerName: client?.name ?? m.claimant, email: client?.email ?? null, phone: client?.phone ?? null,
        claimStatus: m.status, policyDetails: m.policyDetails, claimType: "main_claim" as const, claimMode: m.claimMode,
        admissionDate: m.admissionDate, intimationDate: m.intimationDate, submissionDate: m.submissionDate, settlementDate: m.settlementDate,
        claimedAmount: String(m.claimed), settledAmount: String(m.settled), rmId: userByName.get(ownerKey(m.owner))?.id ?? client?.rm_id ?? null,
        comments: m.comments, details: m.details,
      };
      const old = haveClaims.get(m.wcaId);
      if (old) {
        if (client && old.investor_id !== client.id) { moves.insurance_claims.push({ id: old.id, from: old.investor_id, to: client }); claims.moved++; }
        if (!old.untouched) { claims.keptAsEdited++; continue; }
        if (old.claim_status === m.status && old.claimed === m.claimed && old.settled === m.settled && old.settled_on === m.settlementDate
          && old.comments === m.comments && same(old.details) === same(m.details)) { claims.already++; continue; }
        await tx.execute(sql`
          UPDATE insurance_claims SET claim_status = ${m.status}, claimed_amount = ${values.claimedAmount}::numeric, settled_amount = ${values.settledAmount}::numeric,
                 settlement_date = ${m.settlementDate}::date, details = ${JSON.stringify(m.details)}::jsonb, comments = ${m.comments}
           WHERE id = ${old.id}::uuid AND tenant_id = ${T}::uuid
        `);
        claims.updated++;
        continue;
      }
      if (!client) noClient++;
      if (m.unclear) unclear++;
      bump(cStatus, m.status);
      const id = uuid();
      waiting.push({ type: "claim", id, owner: m.owner, heldBy: values.rmId });
      claimRows.push({ id, tenantId: T, ...values, createdAt: now, updatedAt: now });
      claims.created++;
    }
    for (let i = 0; i < claimRows.length; i += CHUNK) await tx.insert(insuranceClaims).values(claimRows.slice(i, i + CHUNK));
    await moveAll("insurance_claims");

    await waitForOwners(tx, T, waiting);
    await giveWaitingWork(tx, T);

    const apart = new Map<string, WcaResult["separated"][number]>();
    for (const [kind, list] of [["policies", moves.insurance_policies], ["claims", moves.insurance_claims]] as const) {
      for (const m of list) {
        const mine = ownIds.get(m.to.id);
        if (!mine) continue;
        const key = `${m.to.id}|${m.from}`;
        (apart.get(key) ?? apart.set(key, { name: mine.name, from: nameOf.get(m.from ?? "") ?? "No client", policies: 0, claims: 0, isNew: mine.isNew }).get(key)!)[kind]++;
      }
    }

    const notes: string[] = [];
    if (policies.moved + claims.moved) notes.push(`${policies.moved} policies and ${claims.moved} claims already here stand under another client. They move to the client this file names.`);
    if (back.size) notes.push(`${back.size} clients are in the Trash. They come back with their insurance, under the RM they had.`);
    if (ends.assumed) notes.push(`${ends.assumed} policies have no end date in WCA, or one before the start. It is read from the start date, and each says so in its remarks.`);
    if (ends.none) notes.push(`${ends.none} policies have no start or end date in WCA. They come in without dates.`);
    if (noClient) notes.push(`${noClient} claims have no client in WCA either; they come in under the claimant's name.`);
    if (unclear) notes.push(`${unclear} claims were closed in WCA with no settlement and no reason. They come in as Withdrawn with a note; check them.`);
    const lost = [...pOwner.keys()].filter((o) => o !== "Nobody" && !userByName.has(ownerKey(o)));
    if (lost.length) notes.push(`${lost.length} people who own policies in WCA have no login here yet; their policies stand with the client's RM and become theirs when they log in.`);

    const result: WcaResult = {
      dryRun: opts.dryRun, exportedAt: data.exportedAt,
      clients: { total: data.clients.length, matched: [...how.values()].reduce((a, b) => a + b, 0), restored: restoredRows, created: newClients.length, left: unmatched.length - newClients.length, how: tallyList(how) },
      restored: [...back.values()].map((b) => ({ name: b.client.name, how: b.how, policies: b.policies, claims: b.claims })).sort((a, b) => b.policies - a.policies),
      unmatched: unmatched.sort((a, b) => b.policies + b.claims - a.policies - a.claims),
      separated: [...apart.values()].sort((a, b) => b.policies - a.policies || a.name.localeCompare(b.name)),
      brought: brought.sort((a, b) => a.state.localeCompare(b.state) || a.name.localeCompare(b.name)),
      agencies,
      policies: { ...policies, premium: { wca: money(premium.wca), aina: money(premium.aina), skipped: money(premium.skipped) }, byStatus: tallyList(pStatus), byType: tallyList(pType) },
      claims: { ...claims, claimed: { wca: money(claimed.wca), aina: money(claimed.aina), skipped: money(claimed.skipped) }, settled: { wca: money(settled.wca), aina: money(settled.aina), skipped: money(settled.skipped) }, byStatus: tallyList(cStatus), unclear, noClient },
      lines: ["personal", "commercial", "unclassified", "unlinked"].flatMap((k) => { const l = lines.get(k); return l ? [{ ...l, premium: money(l.premium), claimed: money(l.claimed) }] : []; }),
      owners: tallyList(pOwner).map((o) => ({ name: o.label, policies: o.count, user: userByName.get(ownerKey(o.label))?.name ?? null })),
      skipped, notes,
    };
    if (opts.dryRun) throw new Rollback(result);
    await recordAudit(tx, {
      tenantId: T, actorUserId: actor.userId, action: "insurance.wca_import", entityType: "tenant", entityId: T,
      after: { exportedAt: data.exportedAt, clientsCreated: newClients.length, clientsRestored: back.size, clientsSeparated: ownIds.size, policies, claims, agencies },
    });
    return result;
  };

  try {
    return await withTenant(T, run, { userId: actor.userId, branchId: actor.branchId ?? undefined, roles: actor.roles });
  } catch (err) {
    if (err instanceof Rollback) return err.result;
    throw err;
  }
}

/** PAN's fourth letter says what the holder is. */
const CATEGORY: Record<string, "huf" | "company" | "partnership" | "trust" | "aop_boi"> = {
  H: "huf", C: "company", F: "partnership", T: "trust", A: "aop_boi", B: "aop_boi",
};
