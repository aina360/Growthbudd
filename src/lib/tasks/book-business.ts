/**
 * A financial task books its business: when a task is created for a request
 * with a `business` mapping (lib/tasks/request-types) — a purchase, SIP,
 * switch, redemption… — the same scheme rows become a Business entry, one line
 * per row, so Operations never keys the transaction a second time.
 *
 * The entry is a DRAFT credited to the client's RM (the business is theirs,
 * whoever raised the task); lib/business/create-entry syncTaskBusinessEntry
 * confirms it when the task is completed and cancels it with the task.
 * SERVER-ONLY.
 */

import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { businessEntries, businessEntryLines, eventsOutbox, investors } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { EntryInput, type EntryInputT } from "@/lib/business/entry-input";
import { entryEventSnapshot, insertBusinessEntry, replaceEntryLines } from "@/lib/business/create-entry";
import { autoBusinessEntryOn } from "@/lib/business/auto-entry";
import { txnAsksBank } from "@/lib/investors/bank-choice";
import { istToday } from "@/lib/dashboard/ops/params";
import { REQUEST_TYPE_BY_KEY, type RequestRow } from "./request-types";
import { modeLabel, type RequestLine } from "./request-lines";
import { paymentModeLabel, type TableLine } from "./request-table-rules";

/** Roles that may book business (the Business entries API's own rule). */
const BOOK_ROLES = ["owner", "branch_head", "rm", "back_office", "ops"];
export const canBookBusiness = (roles: string[]) => roles.some((r) => BOOK_ROLES.includes(r));

const RECURRING = new Set(["sip", "stp", "swp"]);
/** A recurring row's frequency: monthly when it names none. A Daily SIP request has no such box and is daily. */
export const recurringFrequency = (typeLabel: string | undefined, chosen: string | null | undefined) =>
  typeLabel === "Daily SIP" ? "daily" : chosen || "monthly";

export type BookOutcome =
  | { booked: true; entryId: string }
  | { booked: false; reason: "not_business" | "no_rows" | "no_client" | "not_allowed" | "off" };

export async function bookBusinessFromTask(
  tx: Tx,
  ctx: { tenantId: string; userId: string; roles: string[]; clientMeta?: Record<string, unknown> },
  t: { taskId: string; type: string; title: string; investorId: string | null | undefined; rows: RequestRow[] | undefined; mode?: string | null },
): Promise<BookOutcome> {
  const req = REQUEST_TYPE_BY_KEY[t.type];
  if (!req?.business) return { booked: false, reason: "not_business" };
  const rows = (t.rows ?? []).filter((r) => r.schemeName?.trim());
  if (!rows.length) return { booked: false, reason: "no_rows" };
  if (!t.investorId) return { booked: false, reason: "no_client" };
  if (!(await autoBusinessEntryOn(tx, ctx.tenantId))) return { booked: false, reason: "off" };
  if (!canBookBusiness(ctx.roles)) return { booked: false, reason: "not_allowed" };

  const [inv] = await tx
    .select({ id: investors.id, name: investors.name, rmId: investors.rmId })
    .from(investors)
    .where(and(eq(investors.id, t.investorId), eq(investors.tenantId, ctx.tenantId), isNull(investors.deletedAt)))
    .limit(1);
  if (!inv) return { booked: false, reason: "no_client" };

  const { txnType, productType, typeLabel } = req.business;
  const recurring = RECURRING.has(txnType);
  const input = EntryInput.parse({
    investorId: inv.id,
    clientName: inv.name,
    productType,
    businessDate: istToday(new Date()),
    status: "draft",
    rmId: inv.rmId ?? ctx.userId,
    amcName: rows.find((r) => r.amcName)?.amcName ?? null,
    folioNo: rows.find((r) => r.folio)?.folio ?? null,
    notes: [`Booked from task: ${t.title}`, t.mode ? `Mode: ${t.mode === "online" ? "Online" : "Offline"}` : null]
      .filter(Boolean)
      .join(" · "),
    lines: rows.map((r) => ({
      schemeCode: r.schemeCode ?? null,
      schemeName: r.schemeName.trim(),
      amcName: r.amcName ?? null,
      assetCategory: r.assetCategory ?? null,
      txnType,
      typeLabel: typeLabel ?? null,
      amount: r.amount ?? 0,
      units: r.allUnits ? null : r.units ?? null,
      allUnits: r.allUnits === true,
      frequency: recurring ? (recurringFrequency(typeLabel, r.frequency) as any) : "one_time",
      sipDate: recurring && r.sipDay ? r.sipDay : null,
      fromSchemeCode: r.fromSchemeCode ?? null,
      fromSchemeName: r.fromSchemeName ?? null,
      folioNo: r.folio ?? null,
      notes: null,
    })),
  });
  const { entryId } = await insertBusinessEntry(
    tx,
    { tenantId: ctx.tenantId, userId: ctx.userId, clientMeta: ctx.clientMeta },
    input,
    { registerSips: false, source: { taskId: t.taskId } },
  );
  return { booked: true, entryId };
}

type Client = { id: string; name: string; rmId: string | null };

/** "<client>|<product>" for a row that books business, else null. */
export function bookingKeyOf(l: Partial<RequestLine>): string | null {
  const business = l.requestKey ? REQUEST_TYPE_BY_KEY[l.requestKey]?.business : undefined;
  return business && l.schemeName?.trim() && l.investorId ? `${l.investorId}|${business.productType}` : null;
}

/**
 * The entries a request table books: each member's rows that book business
 * become ONE draft entry per product (mutual fund / PMS / AIF), every line
 * carrying its own transaction type — a SIP and a lumpsum for the same client
 * sit in one entry, as Operations would key them. Credited to each member's RM.
 */
export function entryDraftsOf(
  t: { title: string; lines: RequestLine[] },
  clients: Map<string, Client>,
  by: { userId: string; today: string },
): Map<string, EntryInputT> {
  const groups = new Map<string, RequestLine[]>();
  for (const l of t.lines) {
    const k = bookingKeyOf(l);
    if (k) groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  const out = new Map<string, EntryInputT>();
  for (const [k, lines] of groups) {
    const inv = clients.get(lines[0].investorId);
    if (!inv) continue;
    const { productType } = REQUEST_TYPE_BY_KEY[lines[0].requestKey].business!;
    const modes = [...new Set(lines.flatMap((l) => (l.mode ? [modeLabel(l.requestKey, l.mode)] : [])))];
    // One platform for all of them goes on the entry; several are named on their own lines.
    const platforms = [...new Set(lines.map((l) => (l as TableLine).platform ?? ""))];
    const several = platforms.length > 1;
    out.set(k, EntryInput.parse({
      investorId: inv.id,
      clientName: inv.name,
      productType,
      platform: several ? null : platforms[0] || null,
      businessDate: by.today,
      status: "draft",
      rmId: inv.rmId ?? by.userId,
      amcName: lines.find((r) => r.amcName)?.amcName ?? null,
      folioNo: lines.find((r) => r.folio)?.folio ?? null,
      notes: [`Booked from task: ${t.title}`, modes.length === 1 ? `Mode: ${modes[0]}` : null]
        .filter(Boolean)
        .join(" · "),
      lines: lines.map((r) => {
        const { txnType, typeLabel } = REQUEST_TYPE_BY_KEY[r.requestKey].business!;
        const recurring = RECURRING.has(txnType);
        return {
          schemeCode: r.schemeCode ?? null,
          schemeName: r.schemeName!.trim(),
          amcName: r.amcName ?? null,
          assetCategory: r.assetCategory ?? null,
          txnType,
          typeLabel: typeLabel ?? null,
          amount: r.amount ?? 0,
          units: r.allUnits ? null : r.units ?? null,
          allUnits: r.allUnits === true,
          frequency: recurring ? (recurringFrequency(typeLabel, r.frequency) as any) : "one_time",
          sipDate: recurring && r.sipDay ? r.sipDay : null,
          sipStartDate: txnType === "sip" ? (r as TableLine).startDate ?? null : null,
          fromSchemeCode: r.fromSchemeCode ?? null,
          fromSchemeName: r.fromSchemeName ?? null,
          folioNo: r.folio ?? null,
          preferredBank: (r as TableLine).preferredBank ?? null,
          notes: [
            r.note,
            several && (r as TableLine).platform ? `Platform: ${(r as TableLine).platform}` : null,
            (r as TableLine).paymentMode ? `Payment: ${paymentModeLabel((r as TableLine).paymentMode!)}` : null,
          ].filter(Boolean).join(" · ") || null,
        };
      }),
    }));
  }
  return out;
}

async function clientsOf(tx: Tx, tenantId: string, lines: Array<Partial<RequestLine>>): Promise<Map<string, Client>> {
  const ids = [...new Set(lines.filter(bookingKeyOf).map((l) => l.investorId!))];
  if (!ids.length) return new Map();
  const rows = await tx
    .select({ id: investors.id, name: investors.name, rmId: investors.rmId })
    .from(investors)
    .where(and(eq(investors.tenantId, tenantId), inArray(investors.id, ids), isNull(investors.deletedAt)));
  return new Map(rows.map((i) => [i.id, i]));
}

export type BookCtx = { tenantId: string; userId: string; roles: string[]; clientMeta?: Record<string, unknown> };

/** The request table (lib/tasks/request-lines) of a NEW task: rows may be for
 *  different family members and different requests (entryDraftsOf). */
export async function bookBusinessFromLines(
  tx: Tx,
  ctx: BookCtx,
  t: { taskId: string; title: string; lines: RequestLine[] },
): Promise<{ entryIds: string[]; reason?: "not_allowed" }> {
  if (!t.lines.some(bookingKeyOf)) return { entryIds: [] };
  if (!(await autoBusinessEntryOn(tx, ctx.tenantId))) return { entryIds: [] };
  if (!canBookBusiness(ctx.roles)) return { entryIds: [], reason: "not_allowed" };
  const drafts = entryDraftsOf(t, await clientsOf(tx, ctx.tenantId, t.lines), { userId: ctx.userId, today: istToday(new Date()) });
  const entryIds: string[] = [];
  for (const input of drafts.values()) {
    const { entryId } = await insertBusinessEntry(tx, ctx, input, { registerSips: false, source: { taskId: t.taskId } });
    entryIds.push(entryId);
  }
  return { entryIds };
}

/**
 * A line as the task wrote it, to tell a draft nobody touched from one somebody
 * edited in Business Entries.
 */
export function lineMark(l: {
  schemeName: string; txnType: string; amount: string | number; units?: string | number | null; allUnits?: boolean | null;
  frequency?: string | null; sipDate?: string | null; sipStartDate?: string | null; fromSchemeName?: string | null; folioNo?: string | null;
  notes?: string | null; preferredBank?: string | null; typeLabel?: string | null; sipReminderDate?: string | null;
  sipPauseMonths?: number | null; sipPauseDate?: string | null;
}): string {
  const sip = l.txnType === "sip";
  return JSON.stringify([
    l.schemeName, l.txnType, Number(l.amount).toFixed(2), l.units == null || l.allUnits ? "" : Number(l.units).toFixed(4), l.allUnits === true,
    // A Daily SIP's is not typed (older drafts hold none), so it says nothing about an edit.
    l.typeLabel === "Daily SIP" ? "" : l.frequency ?? "", sip ? l.sipDate ?? "" : "", sip ? l.sipStartDate ?? "" : "", l.fromSchemeName ?? "", l.folioNo ?? "", l.notes ?? "",
    txnAsksBank(l.txnType) ? l.preferredBank || "" : "", l.typeLabel || "", sip ? l.sipReminderDate ?? "" : "",
    l.sipPauseMonths ?? "", l.sipPauseDate ?? "",
  ]);
}

/**
 * An open task's requests were edited: its Business entries follow.
 *
 *  - An entry still a draft, holding exactly what the task wrote, takes the new
 *    rows; with no rows left it is cancelled and the task lets go of it.
 *  - A client or product the task had no rows for gets its own new draft.
 *  - An entry already confirmed, or edited by hand in Business Entries, is never
 *    overwritten, and rows that were left unbooked before are not booked now.
 *
 * With the firm's automatic entries off (lib/business/auto-entry), the entries the task has
 * still follow it, and no new one is made — except for `fresh` rows.
 *
 * `fresh` (flag taskEntryOnStatus): the rows of `after` that were just set to
 * "Business Entry". Where their entry cannot take them, they get one of their own.
 *
 * Returns the task's entry ids and what the person must look at themselves.
 */
export async function rebookBusinessFromLines(
  tx: Tx,
  ctx: BookCtx,
  t: { taskId: string; title: string; entryIds: string[]; before: TableLine[]; after: TableLine[]; fresh?: TableLine[] },
): Promise<{ entryIds: string[]; updated: number; added: number; cancelled: number; left: number; leftKeys: string[] }> {
  const out = { entryIds: [...t.entryIds], updated: 0, added: 0, cancelled: 0, left: 0, leftKeys: [] as string[] };
  const mayAdd = t.fresh !== undefined || (await autoBusinessEntryOn(tx, ctx.tenantId));
  if (!mayAdd && !t.entryIds.length) return out;
  const clients = await clientsOf(tx, ctx.tenantId, [...t.before, ...t.after]);
  const by = { userId: ctx.userId, today: istToday(new Date()) };
  const was = entryDraftsOf({ title: t.title, lines: t.before }, clients, by);
  const now = entryDraftsOf({ title: t.title, lines: t.after }, clients, by);
  const marks = (d: EntryInputT | undefined) => (d?.lines ?? []).map(lineMark).join("\n");
  // The codes and categories are not in the mark, so a scheme re-picked under the same name still counts as a change.
  const content = (d: EntryInputT | undefined) => JSON.stringify([d?.lines, d?.notes, d?.platform]);
  const same = (k: string) => content(was.get(k)) === content(now.get(k));
  const changed = [...new Set([...was.keys(), ...now.keys()])].filter((k) => !same(k));
  if (!changed.length) return out;
  if (!canBookBusiness(ctx.roles)) return { ...out, left: changed.length, leftKeys: changed };

  const entries = t.entryIds.length
    ? await tx.select().from(businessEntries).where(and(eq(businessEntries.tenantId, ctx.tenantId), inArray(businessEntries.id, t.entryIds))).for("update")
    : [];
  for (const k of changed) {
    const next = now.get(k);
    const old = was.get(k);
    // Off: a client or product the task never had an entry for gets none, and nothing is left to look at.
    if (!mayAdd && !entries.some((e) => `${e.investorId}|${e.productType}` === k)) continue;
    if (next && !old) {
      if (!mayAdd) continue;
      const { entryId } = await insertBusinessEntry(tx, ctx, next, { registerSips: false, source: { taskId: t.taskId } });
      out.entryIds.push(entryId);
      out.added++;
      continue;
    }
    const entry = entries.find((e) => `${e.investorId}|${e.productType}` === k && e.status === "draft");
    const lines = entry
      ? await tx.select().from(businessEntryLines).where(eq(businessEntryLines.entryId, entry.id)).orderBy(asc(businessEntryLines.sortOrder))
      : [];
    if (!entry || lines.map(lineMark).join("\n") !== marks(old)) {
      const own = t.fresh?.length ? entryDraftsOf({ title: t.title, lines: t.fresh }, clients, by).get(k) : undefined;
      if (own) {
        const { entryId } = await insertBusinessEntry(tx, ctx, own, { registerSips: false, source: { taskId: t.taskId } });
        out.entryIds.push(entryId);
        out.added++;
        const rest = entryDraftsOf({ title: t.title, lines: t.after.filter((l) => !t.fresh!.includes(l)) }, clients, by).get(k);
        if (marks(rest) === marks(old)) continue;
      }
      out.left++;
      out.leftKeys.push(k);
      continue;
    }
    const set: Partial<typeof businessEntries.$inferInsert> = { updatedAt: new Date() };
    if (next) {
      Object.assign(set, await replaceEntryLines(tx, ctx.tenantId, entry.id, next.lines));
      // The header's own AMC, folio, platform and note follow only while they are the ones the task wrote.
      if ((entry.amcName ?? null) === (old!.amcName ?? null)) set.amcName = next.amcName ?? null;
      if ((entry.folioNo ?? null) === (old!.folioNo ?? null)) set.folioNo = next.folioNo ?? null;
      if ((entry.platform ?? null) === (old!.platform ?? null)) set.platform = next.platform ?? null;
      if ((entry.notes ?? null) === (old!.notes ?? null)) set.notes = next.notes ?? null;
      out.updated++;
    } else {
      set.status = "cancelled";
      out.entryIds = out.entryIds.filter((id) => id !== entry.id);
      out.cancelled++;
    }
    const [after] = await tx.update(businessEntries).set(set).where(and(eq(businessEntries.id, entry.id), eq(businessEntries.tenantId, ctx.tenantId))).returning();
    await tx.insert(eventsOutbox).values({
      tenantId: ctx.tenantId,
      kind: "business_entry.updated",
      entityType: "business_entry",
      entityId: entry.id,
      before: entryEventSnapshot(entry),
      after: entryEventSnapshot(after),
      meta: { userId: ctx.userId, taskId: t.taskId },
    });
    await recordAudit(tx, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action: next ? "business_entry.update" : "business_entry.cancel",
      entityType: "business_entry",
      entityId: entry.id,
      before: { status: entry.status, total: entry.totalAmount, lines: lines.length },
      after: { status: after.status, total: after.totalAmount, ...(next ? { lines: next.lines.length } : {}), fromTaskId: t.taskId },
      ...(ctx.clientMeta ?? {}),
    });
  }
  return out;
}

/**
 * Flag taskEntryOnStatus: the rows set to "Business Entry" are the ones in
 * Business Entries (lib/business/entry-on-status). `before` / `after` are the
 * task's rows; the returned ones carry `booked`, and only the entries still
 * there are kept. A row whose entry was deleted or cancelled stays out, whatever
 * else changes on the task, until it is moved off "Business Entry" and set again.
 */
export async function bookRowsOnStatus(
  tx: Tx,
  ctx: BookCtx,
  t: { taskId: string; title: string; entryIds: string[]; before: TableLine[]; after: TableLine[] },
) {
  const live = t.entryIds.length
    ? await tx.select({ id: businessEntries.id, investorId: businessEntries.investorId, productType: businessEntries.productType }).from(businessEntries)
        .where(and(eq(businessEntries.tenantId, ctx.tenantId), inArray(businessEntries.id, t.entryIds), ne(businessEntries.status, "cancelled")))
    : [];
  const liveKeys = new Set(live.map((e) => `${e.investorId}|${e.productType}`));
  const gone = new Set(t.before.flatMap((l) => { const k = bookingKeyOf(l); return l.booked && k && !liveKeys.has(k) ? [k] : []; }));
  const held = (l: TableLine) => { const k = bookingKeyOf(l); return l.booked === true && k !== null && !gone.has(k); };
  // Kept as `booked: false`, so a later entry of the same client and product is not taken for its own.
  const dropped = (l: TableLine) => l.txnStatus === "business_entry" && (l.booked === false || (l.booked === true && gone.has(bookingKeyOf(l) ?? "")));
  const wanted = (l: TableLine) => bookingKeyOf(l) !== null && !dropped(l) && (l.txnStatus === "business_entry" || (l.txnStatus === "completed" && held(l)));
  const after = t.after.filter(wanted);
  const fresh = after.filter((l) => !held(l));
  if (fresh.length && !canBookBusiness(ctx.roles)) {
    throw Object.assign(new Error("Your role cannot add a Business entry. Ask Operations to set this status."), { status: 403 });
  }
  const r = await rebookBusinessFromLines(tx, ctx, {
    taskId: t.taskId, title: t.title, entryIds: live.map((e) => e.id), before: t.before.filter(held), after, fresh,
  });
  // A row its entry could not let go of (confirmed, edited by hand) is still in it.
  const left = new Set(r.leftKeys);
  const lines = t.after.map((l) => {
    const { booked: _b, ...rest } = l;
    if (dropped(l)) return { ...rest, booked: false };
    return wanted(l) || (held(l) && left.has(bookingKeyOf(l)!)) ? { ...rest, booked: true } : (rest as TableLine);
  });
  return { ...r, lines };
}
