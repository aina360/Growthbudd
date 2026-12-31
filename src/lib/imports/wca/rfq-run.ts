/**
 * WCA CRM's requests for quotation → Aina, in one transaction (2026-12-31, We
 * Care only). A preview and an import are the same code; a preview rolls back.
 *
 * Nothing is sent and nothing fires: no event, no task, no notification, and
 * the reminders already due are marked as given. A request comes in once
 * (source_ref); a second run adds the new ones and only links the policies
 * that have come in since.
 */

import { and, eq, isNull, sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { auditLog, blueprintInstances, blueprintStageHistory, clientOpportunities, insuranceRfqQuotes, insuranceRfqs, investors } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth/session";
import { ensureInstanceFor } from "@/lib/blueprints/poly-engine";
import { typeLabel } from "@/lib/insurance/rfq/core";
import { productOfType } from "@/lib/insurance/rfq/form";
import { addRfqFile, fileName } from "@/lib/insurance/rfq/files";
import { columnOf, COLUMNS } from "@/lib/insurance/rfq/list-core";
import { alertsFor } from "@/lib/insurance/rfq/scan";
import { fail, need, scope } from "@/lib/insurance/rfq/service";
import { istToday } from "@/lib/insurance/rfq/renewal-core";
import { healthFields } from "@/lib/investors/health";
import { insuranceJourneyFor } from "@/lib/opportunities/stages";
import { giveWaitingWork, ownerKey, waitForOwners, type WaitingOwner } from "../waiting-owners";
import { findWcaClients, personKey, txt, type AinaClient, type WcaRow } from "./map";
import { mapWcaRfq, type WcaRfq } from "./rfq-map";
import type { WcaActor } from "./run";

type Count = { label: string; count: number };
export type WcaRfqResult = {
  dryRun: boolean; total: number; created: number; already: number; linked: number;
  byColumn: Count[]; byType: Count[]; quotes: number; premium: number;
  clients: { matched: number; restored: string[]; created: string[] };
  owners: Array<{ name: string; user: string | null; count: number }>;
  left: Array<{ rfqNo: string; client: string; why: string }>;
};

class Rollback extends Error { constructor(public result: WcaRfqResult) { super("dry run"); } }
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const tally = (m: Map<string, number>): Count[] => [...m].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
const CLIENT_NOTE = "Client brought in from WCA CRM (RFQ).";
const phone = (v: string) => v.replace(/[^0-9]/g, "").slice(-10);

export async function importWcaRfqs(actor: WcaActor, rows: WcaRow[], opts: { dryRun: boolean; createClients: boolean }): Promise<WcaRfqResult> {
  const T = actor.tenantId, today = istToday();
  const run = async (tx: Tx): Promise<WcaRfqResult> => {
    const all = rows.map(mapWcaRfq);
    const have = new Map(((await tx.execute(sql`
      SELECT r.source_ref, r.id, o.id AS opp, o.owner_id, o.created_by, o.investor_id, i.rm_id,
             i.notes = ${CLIENT_NOTE} AND i.rm_id = o.created_by AS client_made,
             EXISTS (SELECT 1 FROM waiting_owners w WHERE w.tenant_id = r.tenant_id AND w.record_type = 'opportunity' AND w.record_id = o.id) AS noted
        FROM insurance_rfqs r JOIN client_opportunities o ON o.id = r.opportunity_id JOIN investors i ON i.id = o.investor_id
       WHERE r.tenant_id = ${T}::uuid AND r.source_ref IS NOT NULL`)).rows as Array<{ source_ref: string; id: string; opp: string; owner_id: string | null; created_by: string | null; investor_id: string; rm_id: string | null; client_made: boolean | null; noted: boolean }>).map((r) => [r.source_ref, r]));
    const numbers = new Set(((await tx.execute(sql`SELECT rfq_no FROM insurance_rfqs WHERE tenant_id = ${T}::uuid`)).rows as Array<{ rfq_no: string }>).map((r) => r.rfq_no));
    const users = new Map(((await tx.execute(sql`SELECT id, name, branch_id FROM users WHERE tenant_id = ${T}::uuid AND status <> 'offboarded' AND deleted_at IS NULL`)).rows as Array<{ id: string; name: string; branch_id: string | null }>).map((u) => [ownerKey(u.name), u]));
    const everyone = (await tx.execute(sql`
      SELECT id, name, pan, phone, email, dob::text AS dob, rm_id, branch_id, deleted_at IS NOT NULL AS trashed FROM investors WHERE tenant_id = ${T}::uuid AND merged_into_id IS NULL`)).rows as Array<AinaClient & { trashed: boolean }>;
    const policies = new Map(((await tx.execute(sql`
      SELECT id, details->>'wcaId' AS wca, investor_id, next_premium_due_date::text AS due FROM insurance_policies WHERE tenant_id = ${T}::uuid AND details ? 'wcaId'`)).rows as Array<{ id: string; wca: string; investor_id: string; due: string | null }>).map((p) => [p.wca, p]));
    const matches = findWcaClients(all.map((r) => r.client), everyone.filter((c) => !c.trashed), everyone.filter((c) => c.trashed));

    const byColumn = new Map<string, number>(), byType = new Map<string, number>(), left: WcaRfqResult["left"] = [], owners = new Map<string, WcaRfqResult["owners"][number]>();
    const made = new Map<string, AinaClient>(), restored = new Map<string, string>(), found = new Set<string>();
    const waiting: WaitingOwner[] = [];
    const count = (name: string, user?: { name: string }) => { (owners.get(name) ?? owners.set(name, { name: name || "Nobody", user: user?.name ?? null, count: 0 }).get(name)!).count++; };
    let created = 0, already = 0, linked = 0, quotes = 0, premium = 0;

    for (const r of all) {
      const ref = `wca:${r.wcaId}`, had = have.get(ref), owner = users.get(ownerKey(r.owner));
      const old = r.renewsWca ? policies.get(r.renewsWca) : undefined, now = r.madeWca ? policies.get(r.madeWca) : undefined;
      if (had) {
        already++;
        // The policies came in after the request did.
        if (old || now) {
          const changed = await tx.execute(sql`
            UPDATE insurance_rfqs SET renewal_due_on = CASE WHEN renewal_of IS NULL THEN ${old?.due ?? null}::date ELSE renewal_due_on END,
                   renewal_of = COALESCE(renewal_of, ${old?.id ?? null}::uuid), renewed_policy_id = COALESCE(renewed_policy_id, ${now?.id ?? null}::uuid), updated_at = now()
             WHERE id = ${had.id}::uuid AND tenant_id = ${T}::uuid AND ((renewal_of IS NULL AND ${old?.id ?? null}::uuid IS NOT NULL) OR (renewed_policy_id IS NULL AND ${now?.id ?? null}::uuid IS NOT NULL))
               AND NOT EXISTS (SELECT 1 FROM insurance_rfqs o WHERE o.tenant_id = ${T}::uuid AND o.id <> ${had.id}::uuid AND o.renewal_of = ${old?.id ?? null}::uuid AND o.renewal_due_on = ${old?.due ?? null}::date)`);
          linked += changed.rowCount ?? 0;
        }
        // Brought in before owners were written down: it still stands with the client's RM or whoever imported it.
        if (!had.noted && ownerKey(r.owner) && had.owner_id && had.owner_id !== owner?.id && [had.rm_id, had.created_by].includes(had.owner_id)) {
          waiting.push({ type: "opportunity", id: had.opp, owner: r.owner, heldBy: had.owner_id });
          if (had.client_made) waiting.push({ type: "client", id: had.investor_id, owner: r.owner, heldBy: had.rm_id });
          count(r.owner, owner);
        }
        continue;
      }
      const skip = (why: string) => left.push({ rfqNo: r.rfqNo, client: r.client.client_name, why });
      if (!r.wcaId || !r.rfqNo) { skip("No number in WCA"); continue; }
      if (numbers.has(r.rfqNo)) { skip("Aina already has an RFQ with this number"); continue; }

      count(r.owner, owner);

      // ── The client: the policy's own, else by name and a second fact ──
      let client: AinaClient | undefined = old && everyone.find((c) => c.id === old.investor_id && !c.trashed);
      if (!client) {
        const m = matches.get(r.wcaId)!;
        if ("client" in m) {
          client = m.client;
          if (m.trashed && !restored.has(client.id)) {
            await tx.update(investors).set({ deletedAt: null, deletedBy: null, updatedAt: new Date() }).where(and(eq(investors.id, client.id), eq(investors.tenantId, T)));
            await tx.insert(auditLog).values({ tenantId: T, actorUserId: actor.userId, actorType: "user", action: "investor.restore", entityType: "investor", entityId: client.id, after: { name: client.name, reason: "rfq_in_wca", matchedBy: m.how } });
            restored.set(client.id, client.name);
          }
        } else {
          const key = `${personKey(r.client.client_name)}|${phone(r.client.mobile)}`;
          client = made.get(key);
          if (!client) {
            if (m.why !== "not in Aina" || !opts.createClients || !r.client.client_name) { skip(m.why === "not in Aina" ? "Client not in Aina" : `Client: ${m.why}`); continue; }
            client = await addClient(tx, actor, r, owner);
            made.set(key, client);
            if (!owner) waiting.push({ type: "client", id: client.id, owner: r.owner, heldBy: client.rm_id });
          }
        }
      }
      if (![...made.values()].includes(client)) found.add(client.id);

      const ownerId = owner?.id ?? client.rm_id ?? actor.userId;
      const { stage, opportunityId } = await insertRfq(tx, actor, r, { client, ownerId, old, now, ref, today });
      waiting.push({ type: "opportunity", id: opportunityId, owner: r.owner, heldBy: ownerId });
      numbers.add(r.rfqNo);
      created++;
      quotes += r.quotes.filter((q) => q.quoted).length;
      premium += r.quotes.find((q) => q.picked)?.premium ?? 0;
      bump(byType, typeLabel(r.policyType));
      const column = columnOf({ status: r.state === "won" || r.state === "lost" ? r.state : "open", stage, sharedOn: r.sharedAt, quotes: r.quotes.map((q) => ({ insurer: q.insurer, status: q.quoted ? "quoted" : "awaited", asked: q.asked, premium: q.premium, recommended: q.picked, days: null })) });
      bump(byColumn, COLUMNS.find((c) => c.key === column)!.label);
    }

    await waitForOwners(tx, T, waiting);
    await giveWaitingWork(tx, T);

    const result: WcaRfqResult = {
      dryRun: opts.dryRun, total: rows.length, created, already, linked, byColumn: tally(byColumn), byType: tally(byType), quotes, premium,
      clients: { matched: found.size - restored.size, restored: [...restored.values()], created: [...made.values()].map((c) => c.name) },
      owners: [...owners.values()].sort((a, b) => b.count - a.count), left,
    };
    if (!opts.dryRun && created + linked > 0) await recordAudit(tx, { tenantId: T, actorUserId: actor.userId, action: "insurance_rfq.import", entityType: "tenant", entityId: T, after: { source: "WCA CRM", created, already, linked } });
    if (opts.dryRun) throw new Rollback(result);
    return result;
  };
  return withTenant(T, run, { userId: actor.userId, roles: actor.roles }).catch((e) => { if (e instanceof Rollback) return e.result; throw e; });
}

async function addClient(tx: Tx, actor: WcaActor, r: WcaRfq, owner?: { id: string; branch_id: string | null }): Promise<AinaClient> {
  const c: AinaClient = {
    id: crypto.randomUUID(), name: r.client.client_name.replace(/\s+/g, " "), pan: null, phone: phone(r.client.mobile) || null, email: r.client.email.toLowerCase() || null, dob: null,
    rm_id: owner?.id ?? actor.userId, branch_id: owner?.branch_id ?? actor.branchId,
  };
  await tx.insert(investors).values({
    id: c.id, tenantId: actor.tenantId, branchId: c.branch_id, rmId: c.rm_id, name: c.name,
    // PAN is optional in the database (migration 0129) though the Drizzle type says NOT NULL.
    pan: sql`NULL` as unknown as string, dedupPan: false, phone: c.phone, whatsappPhone: c.phone, email: c.email,
    notes: CLIENT_NOTE, kycStatus: "pending", status: "active", ...healthFields({ status: "active", kycStatus: "pending" }),
  });
  return c;
}

type Place = { client: AinaClient; ownerId: string; old?: { id: string; investor_id: string; due: string | null }; now?: { id: string }; ref: string; today: string };

async function insertRfq(tx: Tx, actor: WcaActor, r: WcaRfq, at: Place): Promise<{ stage: string; opportunityId: string }> {
  const T = actor.tenantId, product = productOfType(r.policyType), journey = insuranceJourneyFor(product), createdAt = new Date(r.createdAt);
  const quoted = r.quotes.filter((q) => q.quoted), pick = quoted.find((q) => q.picked), approved = quoted.find((q) => q.approved);
  const asStep = (q: (typeof quoted)[number]) => ({ insurer: q.insurer, plan: null, premium: q.premium, sumAssured: r.sumInsured ?? (Number(q.terms.idv) || null) });
  const seen = !!r.sharedAt || !!approved || r.state === "policy" || r.state === "won";
  const life = journey === "ins_life";
  const stage = r.state === "won" || r.state === "lost" ? r.state : r.state === "policy" ? (life ? "li_decision" : "gi_insurer") : life ? "li_quotation" : seen && quoted.length ? "gi_review" : "gi_quotation";
  const closedAt = r.state === "won" || r.state === "lost" ? new Date(r.sharedAt ?? r.createdAt) : null;
  const value = pick?.premium ?? (quoted.length ? Math.min(...quoted.map((q) => q.premium!)) : null);

  const [opp] = await tx.insert(clientOpportunities).values({
    tenantId: T, investorId: at.client.id, product, pipeline: "insurance", source: "manual", ownerId: at.ownerId, createdBy: actor.userId, createdAt, expectedValue: value ? String(value) : null,
    status: r.state === "won" ? "won" : r.state === "lost" ? "lost" : "open", wonAt: r.state === "won" ? closedAt : null, lostAt: r.state === "lost" ? closedAt : null, lostReason: r.lostReason,
    stepDetails: {
      _journey: { variant: journey },
      ...(!life && seen && quoted.length ? { gi_quotation: { quotes: quoted.map(asStep) } } : {}), ...(!life && (approved ?? (r.state !== "open" ? pick : undefined)) ? { gi_review: { chosen: asStep((approved ?? pick)!) } } : {}),
    },
  }).returning({ id: clientOpportunities.id });

  // The journey stands where WCA left it: moved without the events a person's move sends.
  const inst = await ensureInstanceFor(tx, T, "opportunity", opp.id), when = new Date();
  await tx.update(blueprintStageHistory).set({ exitedAt: when, durationSeconds: 0 }).where(and(eq(blueprintStageHistory.tenantId, T), eq(blueprintStageHistory.instanceId, inst.id), isNull(blueprintStageHistory.exitedAt)));
  await tx.insert(blueprintStageHistory).values({ tenantId: T, subjectType: "opportunity", subjectId: opp.id, instanceId: inst.id, stageKey: stage, enteredAt: when, completedBy: actor.userId, transitionName: "Imported", remarks: `From WCA CRM, ${r.rfqNo}` });
  await tx.update(blueprintInstances).set({ currentStageKey: stage, stageEnteredAt: when, status: r.state === "won" ? "completed" : r.state === "lost" ? "lost" : "in_progress", completedAt: closedAt, updatedAt: when })
    .where(and(eq(blueprintInstances.id, inst.id), eq(blueprintInstances.tenantId, T)));

  // One request per renewal: a second one for the same policy keeps its details only.
  const taken = at.old?.due ? (await tx.execute(sql`SELECT 1 FROM insurance_rfqs WHERE tenant_id = ${T}::uuid AND renewal_of = ${at.old.id}::uuid AND renewal_due_on = ${at.old.due}::date`)).rows.length > 0 : true;
  const sharedOn = r.sharedAt?.slice(0, 10) ?? null;
  const due = alertsFor({ opportunityId: opp.id, rfqNo: r.rfqNo, client: at.client.name, stage, quoteDueOn: r.quoteDueOn, replyBy: null, validTill: null, sharedOn, waiting: [], quotes: quoted.length, alerts: {} }, at.today);
  const [rfq] = await tx.insert(insuranceRfqs).values({
    tenantId: T, opportunityId: opp.id, rfqNo: r.rfqNo, sourceRef: at.ref, policyType: r.policyType, nature: r.nature, priority: r.priority, sumInsured: r.sumInsured ? String(r.sumInsured) : null,
    details: r.details, schedules: r.schedules, covers: r.covers, notes: r.notes, internalNotes: r.internalNotes, quoteDueOn: r.quoteDueOn, sharedAt: r.sharedAt ? new Date(r.sharedAt) : null, paymentLink: r.paymentLink,
    alerts: Object.fromEntries(due.map((a) => [a.key, a.stamp])), createdBy: actor.userId, createdAt,
    ...(at.old && !taken ? { renewalOf: at.old.id, renewalDueOn: at.old.due } : {}), renewedPolicyId: at.now?.id ?? null,
  }).returning({ id: insuranceRfqs.id });
  if (r.quotes.length) await tx.insert(insuranceRfqQuotes).values(r.quotes.map((q, i) => ({
    tenantId: T, rfqId: rfq.id, insurer: q.insurer, email: q.email, status: q.quoted ? "quoted" as const : "awaited" as const, askedAt: q.asked ? createdAt : null,
    premium: q.premium ? String(q.premium) : null, terms: q.terms, covers: q.covers, recommended: q.picked,
    // WCA's order.
    createdAt: new Date(createdAt.getTime() + i),
  })));
  await tx.insert(auditLog).values({ tenantId: T, actorUserId: actor.userId, actorType: "user", action: "insurance_rfq.create", entityType: "opportunity", entityId: opp.id, after: { rfqNo: r.rfqNo, from: "WCA CRM" } });
  return { stage, opportunityId: opp.id };
}

/** One paper of an imported request. A file already there is not added twice. */
export async function importWcaRfqFile(s: SessionUser, to: { wcaId: string } & ({ slot: string } | { insurer: string }), file: { name: string; bytes: Buffer }): Promise<{ added: boolean }> {
  return withTenant(s.tenantId, async (tx) => {
    const [opp] = await tx.select({ o: clientOpportunities }).from(insuranceRfqs).innerJoin(clientOpportunities, eq(clientOpportunities.id, insuranceRfqs.opportunityId))
      .where(and(eq(insuranceRfqs.tenantId, s.tenantId), eq(clientOpportunities.tenantId, s.tenantId), eq(insuranceRfqs.sourceRef, `wca:${to.wcaId}`))).limit(1);
    if (!opp) throw fail("Not found", 404);
    const rfq = await need(tx, s, opp.o);
    if ("insurer" in to) {
      const q = rfq.quotes.find((x) => x.insurer.toLowerCase() === to.insurer.toLowerCase());
      if (!q) throw fail("Not found", 404);
      if (q.document) return { added: false };
      await addRfqFile(tx, s, opp.o, { quoteId: q.id }, file);
    } else {
      if (rfq.files?.some((x) => x.slot === to.slot && x.name === fileName(file.name))) return { added: false };
      await addRfqFile(tx, s, opp.o, { slot: to.slot }, file);
    }
    return { added: true };
  }, scope(s));
}
