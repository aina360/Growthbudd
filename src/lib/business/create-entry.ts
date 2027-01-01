/**
 * Creating a Business entry — one implementation for the Business entries
 * form (POST /api/business-entries) and for a financial task that books
 * business (POST /api/tasks), so an entry looks the same whichever way it
 * arrived and Operations never keys the same transaction twice.
 *
 * Also: registering an entry's SIP lines in the SIP book, and keeping a
 * task-created entry's status in step with its task
 * (draft → confirmed when the task is completed, unless the firm keeps task
 * entries in draft; cancelled with the task).
 * SERVER-ONLY.
 */

import { v4 as uuid } from "uuid";
import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { businessEntries, businessEntryLines, eventsOutbox, sips } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { refreshActiveSipAmount } from "@/lib/metrics/sip";
import { schemeMatches } from "@/lib/proposals/execution";
import { computeTotals, normalizeLine, type EntryInputT, type LineInputT } from "./entry-input";
import { txnAsksBank } from "@/lib/investors/bank-choice";
import { isSipPause, sipResumeDate } from "./sip-pause";
import { syncJourneyWithEntry } from "./journey";
import { taskEntryStaysDraft } from "./task-draft";

/** A business line's frequency as a SIP frequency. Every real SIP frequency
 *  maps to itself — half-yearly used to fall through to monthly, which counted
 *  a ₹60,000 half-yearly SIP as ₹60,000 a month in the SIP book. `one_time`
 *  is not a SIP frequency at all; it stays monthly as before. */
export function toSipFrequency(f: string | null | undefined): "daily" | "monthly" | "quarterly" | "weekly" | "fortnightly" | "half_yearly" | "yearly" {
  return f === "daily" || f === "quarterly" || f === "weekly" || f === "fortnightly" || f === "half_yearly" || f === "yearly" ? f : "monthly";
}

/** First debit date: the next occurrence of `sipDay` (1..28) on/after the SIP's
 *  start date. Returns the start date itself if no day was captured. */
export function nextInstallmentDate(startISO: string, sipDay: string | null | undefined): string {
  if (!sipDay) return startISO;
  const day = Math.min(28, Math.max(1, Number(sipDay)));
  const base = new Date(`${startISO}T00:00:00Z`);
  let d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), day));
  if (d.getTime() < base.getTime()) d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, day));
  return d.toISOString().slice(0, 10);
}

type Ctx = { tenantId: string; userId: string; clientMeta?: Record<string, unknown> };

type NormalLine = ReturnType<typeof normalizeLine>;

async function insertEntryLines(tx: Tx, tenantId: string, entryId: string, lines: NormalLine[]): Promise<void> {
  const rows = lines.map((l, i) => ({
    id: uuid(),
    tenantId,
    entryId,
    schemeCode: l.schemeCode ?? null,
    schemeName: l.schemeName,
    amcName: l.amcName ?? null,
    assetCategory: l.assetCategory ?? null,
    assetClass: l.assetClass,
    txnType: l.txnType,
    typeLabel: l.typeLabel || null,
    amount: String(l.amount),
    units: l.units != null && !l.allUnits ? String(l.units) : null,
    allUnits: l.allUnits === true,
    frequency: l.frequency ?? null,
    sipDate: l.txnType === "sip" ? l.sipDate ?? null : null,
    sipStartDate: l.txnType === "sip" ? l.sipStartDate ?? null : null,
    sipReminderDate: l.txnType === "sip" ? l.sipReminderDate ?? null : null,
    sipPauseMonths: isSipPause(l.typeLabel) ? l.sipPauseMonths ?? null : null,
    sipPauseDate: isSipPause(l.typeLabel) ? l.sipPauseDate ?? null : null,
    sipResumeDate: isSipPause(l.typeLabel) ? sipResumeDate(l.sipPauseDate, l.sipPauseMonths) : null,
    fromSchemeCode: l.fromSchemeCode ?? null,
    fromSchemeName: l.fromSchemeName ?? null,
    fromAssetClass: l.fromAssetClass ?? null,
    folioNo: l.folioNo ?? null,
    preferredBank: txnAsksBank(l.txnType) ? l.preferredBank || null : null,
    notes: l.notes ?? null,
    sortOrder: i,
  }));
  await tx.insert(businessEntryLines).values(rows);
}

/** Replace every line of an entry. Returns the header totals to write with them. */
export async function replaceEntryLines(tx: Tx, tenantId: string, entryId: string, input: LineInputT[]) {
  const lines = input.map(normalizeLine);
  const totals = computeTotals(lines);
  await tx.delete(businessEntryLines).where(and(eq(businessEntryLines.entryId, entryId), eq(businessEntryLines.tenantId, tenantId)));
  await insertEntryLines(tx, tenantId, entryId, lines);
  return { totalAmount: String(totals.total), assetBreakup: totals.assetBreakup, liquidNet: String(totals.liquidNet) };
}

/** What a business_entry.updated event carries: the snake_case keys the rule criteria and tokens read. */
export function entryEventSnapshot(e: typeof businessEntries.$inferSelect | null | undefined) {
  return e
    ? {
        id: e.id,
        investor_id: e.investorId ?? null,
        client_name: e.clientName,
        product_type: e.productType,
        status: e.status,
        total_amount: e.totalAmount,
        amc_name: e.amcName ?? null,
        platform: e.platform ?? null,
        rm_id: e.rmId ?? null,
        business_date: e.businessDate,
      }
    : null;
}

/**
 * Insert a Business entry (header + lines), emit business_entry.created and
 * audit it. `registerSips` adds every SIP line to the SIP book now — the form
 * does that on create; a task-created DRAFT waits until its task is completed.
 */
export async function insertBusinessEntry(
  tx: Tx,
  ctx: Ctx,
  b: EntryInputT,
  opts: { registerSips: boolean; source?: { taskId: string } },
): Promise<{ entryId: string; total: number }> {
  const lines = b.lines.map(normalizeLine);
  const totals = computeTotals(lines);
  const rmId = b.rmId ?? ctx.userId;
  const entryId = uuid();

  await tx.insert(businessEntries).values({
    id: entryId,
    tenantId: ctx.tenantId,
    investorId: b.investorId ?? null,
    clientName: b.clientName,
    productType: b.productType,
    platform: b.platform ?? null,
    chequeNo: b.chequeNo || null,
    chequeDate: b.chequeDate || null,
    clientBank: b.clientBank || null,
    pan: b.pan || null,
    transactionType: b.transactionType ?? null,
    businessType: b.businessType ?? null,
    associateName: b.associateName || null,
    businessDate: b.businessDate,
    status: b.status,
    rmId,
    amcName: b.amcName ?? null,
    folioNo: b.folioNo ?? null,
    totalAmount: String(totals.total),
    assetBreakup: totals.assetBreakup,
    liquidNet: String(totals.liquidNet),
    notes: b.notes ?? null,
    createdById: ctx.userId,
  } as any);

  await insertEntryLines(tx, ctx.tenantId, entryId, lines);

  if (opts.registerSips) await registerEntrySips(tx, ctx, entryId);
  // Booking business is the client's first order: move their journey.
  await syncJourneyWithEntry(tx, ctx.tenantId, { investorId: b.investorId, productType: b.productType, status: b.status });

  // business_entry.created lets workflow rules react (e.g. a transaction
  // confirmation to the client). The snapshot carries what their criteria and
  // template tokens read.
  await tx.insert(eventsOutbox).values({
    tenantId: ctx.tenantId,
    kind: "business_entry.created",
    entityType: "business_entry",
    entityId: entryId,
    after: {
      id: entryId,
      investor_id: b.investorId ?? null,
      client_name: b.clientName,
      product_type: b.productType,
      status: b.status,
      total_amount: String(totals.total),
      amc_name: b.amcName ?? null,
      platform: b.platform ?? null,
      rm_id: rmId,
      business_date: b.businessDate,
    } as any,
    meta: { userId: ctx.userId, ...(opts.source ? { taskId: opts.source.taskId } : {}) } as any,
  } as any);

  await recordAudit(tx, {
    tenantId: ctx.tenantId,
    actorUserId: ctx.userId,
    action: "business_entry.create",
    entityType: "business_entry",
    entityId: entryId,
    after: {
      clientName: b.clientName,
      productType: b.productType,
      total: totals.total,
      lines: lines.length,
      ...(opts.source ? { fromTaskId: opts.source.taskId } : {}),
    } as any,
    ...(ctx.clientMeta ?? {}),
  });

  return { entryId, total: totals.total };
}

/**
 * Put an entry's SIP lines in the SIP book, so they show in the SIP Tracker
 * and their instalment day drives the reminder workflows. Only for an entry
 * with a linked client. Call it ONCE per entry (on create, or when a
 * task-created draft is confirmed).
 */
export async function registerEntrySips(tx: Tx, ctx: Ctx, entryId: string): Promise<number> {
  const [entry] = await tx
    .select()
    .from(businessEntries)
    .where(and(eq(businessEntries.id, entryId), eq(businessEntries.tenantId, ctx.tenantId)))
    .limit(1);
  if (!entry?.investorId) return 0;
  // Once per entry: a task completed, reopened and completed again must not
  // put the same SIPs in the book twice. sip.created events carry the entry.
  const already = await tx.execute(sql`
    SELECT 1 FROM events_outbox
     WHERE tenant_id = ${ctx.tenantId}::uuid AND kind = 'sip.created' AND meta->>'entryId' = ${entryId}
    UNION ALL
    SELECT 1 FROM audit_log
     WHERE tenant_id = ${ctx.tenantId}::uuid AND action = 'business_entry.sips_registered'
       AND entity_id = ${entryId}::uuid
     LIMIT 1`);
  if (already.rows.length) return 0;
  const allLines = await tx
    .select()
    .from(businessEntryLines)
    .where(and(eq(businessEntryLines.entryId, entryId), eq(businessEntryLines.txnType, "sip" as any)));
  if (!allLines.length) return 0;

  // A SIP already in the book — the registrar's feed brought it in, or it was
  // added by hand — is not added again: same scheme, same amount, same debit
  // day (when both say). Each one in the book answers at most one line.
  const inBook = (await tx.execute(sql`
    SELECT id, scheme_code, scheme_name, amount, sip_date
      FROM sips
     WHERE tenant_id = ${ctx.tenantId}::uuid AND investor_id = ${entry.investorId}::uuid
       AND status IN ('active', 'paused', 'pending')
  `)).rows as Array<{ id: string; scheme_code: string | null; scheme_name: string | null; amount: string; sip_date: string | null }>;
  const used = new Set<string>();
  const lines = allLines.filter((l) => {
    const hit = inBook.find((b) =>
      !used.has(b.id)
      && Math.abs(Number(b.amount) - Number(l.amount)) < 1
      && ((!!l.schemeCode && l.schemeCode === b.scheme_code) || schemeMatches(l.schemeName, b.scheme_name))
      && (!l.sipDate || !b.sip_date || String(Number(l.sipDate)) === String(Number(b.sip_date))));
    if (hit) used.add(hit.id);
    return !hit;
  });
  await recordAudit(tx, {
    tenantId: ctx.tenantId,
    actorUserId: ctx.userId,
    action: "business_entry.sips_registered",
    entityType: "business_entry",
    entityId: entryId,
    after: { added: lines.length, alreadyInBook: allLines.length - lines.length },
  });
  if (!lines.length) return 0;

  const rows = lines.map((l) => ({
    id: uuid(),
    tenantId: ctx.tenantId,
    investorId: entry.investorId!,
    schemeCode: l.schemeCode ?? null,
    schemeName: l.schemeName,
    amcName: l.amcName ?? null,
    folioNumber: l.folioNo ?? entry.folioNo ?? null,
    amount: String(l.amount),
    frequency: toSipFrequency(l.frequency),
    sipDate: l.sipDate ?? null,
    // The line's own start date where one was given, else the day it was booked.
    startDate: l.sipStartDate ?? entry.businessDate,
    nextInstallmentAt: nextInstallmentDate(String(l.sipStartDate ?? entry.businessDate), l.sipDate),
    status: "active" as const,
    rmId: entry.rmId ?? ctx.userId,
  }));
  await tx.insert(sips).values(rows as any);
  await refreshActiveSipAmount(tx, { tenantId: ctx.tenantId, investorIds: [entry.investorId] });
  await tx.insert(eventsOutbox).values(
    rows.map((r) => ({
      tenantId: ctx.tenantId,
      kind: "sip.created",
      entityType: "sip",
      entityId: r.id,
      after: r as any,
      meta: { source: "business_entry", entryId } as any,
    })) as any,
  );
  return rows.length;
}

/**
 * An entry moved from draft (or None, or Reject) to counted (confirmed / emailed) anywhere but its
 * task — the entry page, bulk status, the email send — registers its SIPs, as
 * the task's completion would. A task-booked draft waits for this; once it is
 * past draft the task's own completion does nothing more, so without it the
 * SIP never reached the SIP book. Idempotent (registerEntrySips runs once per
 * entry).
 */
export async function onEntryCounted(
  tx: Tx,
  ctx: Ctx,
  entryId: string,
  beforeStatus: string | null | undefined,
  afterStatus: string | null | undefined,
): Promise<void> {
  if (beforeStatus !== "draft" && beforeStatus !== "none" && beforeStatus !== "rejected") return;
  if (afterStatus !== "confirmed" && afterStatus !== "emailed") return;
  await registerEntrySips(tx, ctx, entryId);
}

/**
 * Keep a task-created Business entry in step with its task:
 *   completed → a draft entry becomes confirmed and its SIPs are registered;
 *   cancelled / moved to Trash → the entry is cancelled (out of every report);
 *   reopened / restored → an entry the task had cancelled goes back to draft.
 * An entry someone has emailed or edited past draft is left alone except for
 * a cancellation. No-op when the task booked no entry.
 *
 * A firm with `taskEntryStaysDraft` confirms nothing from the task: completing
 * it leaves the draft for a person to confirm, and a restored one is a draft
 * again. Cancelling still cancels.
 */
export async function syncTaskBusinessEntry(
  tx: Tx,
  ctx: Ctx,
  task: { id: string; meta: unknown; status?: string | null },
  event: "completed" | "cancelled" | "reopened",
): Promise<void> {
  const meta = (task.meta && typeof task.meta === "object" ? task.meta : {}) as Record<string, unknown>;
  // A request table books one entry per member and product (meta.businessEntryIds).
  const ids = new Set<string>();
  if (typeof meta.businessEntryId === "string") ids.add(meta.businessEntryId);
  if (Array.isArray(meta.businessEntryIds)) for (const x of meta.businessEntryIds) if (typeof x === "string") ids.add(x);
  if (!ids.size) return;
  const staysDraft = event !== "cancelled" && (await taskEntryStaysDraft(tx, ctx.tenantId));
  for (const entryId of ids) await syncOneTaskEntry(tx, ctx, task, event, entryId, staysDraft);
}

async function syncOneTaskEntry(
  tx: Tx,
  ctx: Ctx,
  task: { id: string; meta: unknown; status?: string | null },
  event: "completed" | "cancelled" | "reopened",
  entryId: string,
  staysDraft: boolean,
): Promise<void> {
  const [entry] = await tx
    .select({ id: businessEntries.id, status: businessEntries.status, investorId: businessEntries.investorId, productType: businessEntries.productType })
    .from(businessEntries)
    .where(and(eq(businessEntries.id, entryId), eq(businessEntries.tenantId, ctx.tenantId)))
    .limit(1);
  if (!entry) return;

  let next: "confirmed" | "cancelled" | "draft" | null = null;
  if (event === "completed" && entry.status === "draft" && !staysDraft) next = "confirmed";
  else if (event === "cancelled" && entry.status !== "cancelled") next = "cancelled";
  // Reopened / restored: back to draft — or straight to confirmed for a task
  // that is already completed (restored from Trash).
  else if (event === "reopened" && entry.status === "cancelled") next = task.status === "completed" && !staysDraft ? "confirmed" : "draft";
  if (!next) return;

  await tx
    .update(businessEntries)
    .set({ status: next, updatedAt: sql`now()` } as any)
    .where(and(eq(businessEntries.id, entryId), eq(businessEntries.tenantId, ctx.tenantId)));
  // SIPs join the SIP book on the step to confirmed (once — registerEntrySips
  // skips an entry whose SIPs are already in the book).
  if (next === "confirmed") await registerEntrySips(tx, ctx, entryId);
  await syncJourneyWithEntry(tx, ctx.tenantId, { investorId: entry.investorId, productType: entry.productType, status: next });
  await recordAudit(tx, {
    tenantId: ctx.tenantId,
    actorUserId: ctx.userId,
    action: "business_entry.status_from_task",
    entityType: "business_entry",
    entityId: entryId,
    before: { status: entry.status } as any,
    after: { status: next, taskId: task.id, event } as any,
    ...(ctx.clientMeta ?? {}),
  });
}

/**
 * Entries counted (confirmed / emailed) before every path registered SIPs —
 * a task-booked draft confirmed from the entry page, bulk status or the email
 * send — never put their SIPs in the book. The nightly scan sends each through
 * registerEntrySips once: SIPs the registrar's feed has brought in since are
 * matched and not added twice, and the audit row it writes means the entry is
 * not looked at again.
 */
export async function backfillEntrySips(tx: Tx, tenantId: string, limit = 500): Promise<{ entries: number; sips: number }> {
  const due = (await tx.execute(sql`
    SELECT e.id, COALESCE(e.rm_id, e.created_by_id) AS user_id
      FROM business_entries e
     WHERE e.tenant_id = ${tenantId}::uuid
       AND e.status IN ('confirmed', 'emailed')
       AND e.investor_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM business_entry_lines l WHERE l.entry_id = e.id AND l.txn_type = 'sip')
       AND NOT EXISTS (SELECT 1 FROM events_outbox o
                        WHERE o.tenant_id = e.tenant_id AND o.kind = 'sip.created' AND o.meta->>'entryId' = e.id::text)
       AND NOT EXISTS (SELECT 1 FROM audit_log a
                        WHERE a.tenant_id = e.tenant_id AND a.action = 'business_entry.sips_registered' AND a.entity_id = e.id)
     ORDER BY e.business_date
     LIMIT ${limit}
  `)).rows as Array<{ id: string; user_id: string | null }>;
  let added = 0;
  for (const e of due) {
    if (!e.user_id) continue;
    added += await registerEntrySips(tx, { tenantId, userId: e.user_id }, e.id);
  }
  return { entries: due.length, sips: added };
}
