/**
 * Changing a SIP that is already running on NSE (migration 0363):
 *   pause / resume  XSIP_PAUSE — a pause skips the next two instalments
 *   new amount      XSIP_MOD — once three instalments have gone through; the
 *                   client authorises it on NSE's mail
 *   top-up          SIP_TOPUP — an annual increase; the client authorises it
 *                   on NSE's link (GET_LINK SIP_TOPUP)
 * A step-up can only be set when the SIP is registered (placeOrder). NSE calls
 * never run inside a DB transaction.
 */
import { and, eq } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { investors } from "@/db/schema/investors";
import { nseMandates, nseOrders, nseSchemes, type NseSipChanges } from "@/db/schema/nse";
import { recordAudit } from "@/lib/audit";
import { getNseOrderSettings } from "@/lib/kyc/credentials";
import { nsePost } from "@/lib/kyc/nse-client";
import { NSE_PATHS, indiaTodayIso, pausePayload, readModifyAnswer, readPauseAnswer, xsipModifyPayload, readRegAnswer, topUpPayload, validatePause, validateTopUp } from "./payloads";
import { callError, notEnabled, type Fail, type OrderRow } from "./service";
import { sipRuleErrors } from "./sip-rules";

async function loadSip(tx: Tx, tenantId: string, orderId: string) {
  const [o] = await tx.select().from(nseOrders).where(and(eq(nseOrders.id, orderId), eq(nseOrders.tenantId, tenantId))).limit(1);
  return o ?? null;
}

function liveSipError(o: OrderRow | null): Fail | null {
  if (!o) return { ok: false, error: "SIP not found", status: 404 };
  if (o.kind !== "xsip") return { ok: false, error: "Only a SIP can be paused or topped up.", status: 400 };
  if (!o.exchangeRef) return { ok: false, error: "NSE has not given this SIP a registration number yet.", status: 400 };
  if (o.status !== "accepted" && o.status !== "placed") return { ok: false, error: "This SIP is not running on NSE.", status: 400 };
  if (!o.startDate || !o.frequency || !o.installments) return { ok: false, error: "This SIP's dates are not on record.", status: 400 };
  return null;
}

/** Pause the next two instalments from a date, or resume a paused SIP. */
export async function pauseSip(
  tenantId: string,
  userId: string,
  orderId: string,
  p: { pause: boolean; effectiveDate: string; remarks?: string | null }
): Promise<{ ok: true; order: OrderRow } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => ({ creds: await getNseOrderSettings(tx, tenantId), order: await loadSip(tx, tenantId, orderId) }));
  if (!pre.creds) return notEnabled;
  const bad = liveSipError(pre.order);
  if (bad) return bad;
  const o = pre.order!;
  if (!p.pause && !o.pausedFrom) return { ok: false, error: "This SIP is not paused.", status: 400 };
  const errors = validatePause(p.effectiveDate, indiaTodayIso(), p.pause ? o.nextDueDate : null, o.frequency);
  if (errors.length) return { ok: false, error: errors.join(" "), status: 400 };

  const remarks = (p.remarks ?? "").trim() || (p.pause ? "Paused at the client's request" : "Resumed at the client's request");
  const call = await nsePost(pre.creds, NSE_PATHS.xsipPause, pausePayload(o.exchangeRef!, p.effectiveDate, p.pause, remarks));
  const ans = call.ok ? readPauseAnswer(call.body) : null;
  if (!call.ok) return { ok: false, error: callError(call) };
  if (!ans) return { ok: false, error: "NSE's answer could not be read. Check the SIP on NSE before trying again." };
  if (!ans.success) return { ok: false, error: ans.remark || "NSE did not take the change." };

  const order = await withTenant(tenantId, async (tx) => {
    const changes: NseSipChanges = { ...(o.sipChanges ?? {}) };
    if (p.pause) changes.pause = { from: p.effectiveDate, at: new Date().toISOString(), remark: ans.remark };
    else delete changes.pause;
    const [row] = await tx
      .update(nseOrders)
      .set({ pausedFrom: p.pause ? p.effectiveDate : null, sipChanges: changes, updatedAt: new Date() })
      .where(and(eq(nseOrders.id, o.id), eq(nseOrders.tenantId, tenantId)))
      .returning();
    await recordAudit(tx, {
      tenantId,
      actorUserId: userId,
      action: p.pause ? "nse.sip.paused" : "nse.sip.resumed",
      entityType: "investor",
      entityId: row.investorId,
      after: { orderId: row.id, regNo: row.exchangeRef, effectiveDate: p.effectiveDate, remark: ans.remark },
    });
    return row;
  });
  return { ok: true, order };
}

/** An annual top-up on a running SIP. The client authorises it on NSE's link. */
export async function topUpSip(
  tenantId: string,
  userId: string,
  orderId: string,
  p: { amount: number; startDate: string; endDate: string }
): Promise<{ ok: true; order: OrderRow; link: string | null } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => {
    const order = await loadSip(tx, tenantId, orderId);
    const [client] = order?.investorId
      ? await tx.select({ phone: investors.phone, email: investors.email }).from(investors).where(eq(investors.id, order.investorId)).limit(1)
      : [];
    return { creds: await getNseOrderSettings(tx, tenantId), order, client: client ?? null };
  });
  if (!pre.creds) return notEnabled;
  const bad = liveSipError(pre.order);
  if (bad) return bad;
  const o = pre.order!;
  const digits = (pre.client?.phone ?? "").replace(/\D/g, "");
  const input = {
    clientCode: o.clientCode,
    regNo: o.exchangeRef!,
    instalmentAmount: Number(o.amount ?? 0),
    amount: p.amount,
    startDate: p.startDate,
    endDate: p.endDate,
    mobile: digits.length >= 10 ? digits.slice(-10) : null,
    email: pre.client?.email?.trim() || null,
  };
  const errors = validateTopUp(input, { startDate: o.startDate!, frequency: o.frequency!, installments: o.installments! }, indiaTodayIso());
  if (!input.instalmentAmount) errors.push("This SIP's instalment amount is not on record.");
  if (errors.length) return { ok: false, error: errors.join(" "), status: 400 };

  const call = await nsePost(pre.creds, NSE_PATHS.sipTopup, topUpPayload(input));
  const ans = call.ok ? readRegAnswer(call.body) : null;
  const status: "registered" | "failed" | "unknown" = !call.ok ? (call.kind === "network" || call.kind === "bad_response" || (call.status ?? 0) >= 500 ? "unknown" : "failed") : !ans ? "unknown" : ans.success ? "registered" : "failed";
  const remark = !call.ok ? callError(call) : (ans?.remark ?? null);

  let link: string | null = null;
  if (status === "registered") {
    const l = await nsePost(pre.creds, NSE_PATHS.getLink, { productType: "SIP_TOPUP", productRefId: o.exchangeRef });
    if (l.ok && l.body && typeof l.body === "object") link = String((l.body as Record<string, unknown>).firstHolderLink ?? "").trim() || null;
  }

  const order = await withTenant(tenantId, async (tx) => {
    const changes: NseSipChanges = {
      ...(o.sipChanges ?? {}),
      topUp: { amount: p.amount, startDate: p.startDate, endDate: p.endDate, status, remark, regId: ans?.ref ?? null, link, at: new Date().toISOString() },
    };
    const [row] = await tx
      .update(nseOrders)
      .set({ sipChanges: changes, updatedAt: new Date() })
      .where(and(eq(nseOrders.id, o.id), eq(nseOrders.tenantId, tenantId)))
      .returning();
    await recordAudit(tx, {
      tenantId,
      actorUserId: userId,
      action: status === "registered" ? "nse.sip.topped_up" : "nse.sip.topup_failed",
      entityType: "investor",
      entityId: row.investorId,
      after: { orderId: row.id, regNo: row.exchangeRef, amount: p.amount, startDate: p.startDate, endDate: p.endDate, status, remark },
    });
    return row;
  });
  if (status === "failed") return { ok: false, error: remark || "NSE did not register the top-up." };
  if (status === "unknown") return { ok: false, error: "NSE's answer did not arrive. Check the SIP on NSE before trying again — do not send it twice." };
  return { ok: true, order, link };
}

/** NSE changes a SIP's amount only after three instalments have reached the fund house. */
export const MIN_PAID_FOR_AMOUNT = 3;

/** A new instalment amount from the next instalment on. The client authorises it on NSE. */
export async function changeSipAmount(tenantId: string, userId: string, orderId: string, amount: number): Promise<{ ok: true; order: OrderRow } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => {
    const order = await loadSip(tx, tenantId, orderId);
    const [client] = order?.investorId
      ? await tx.select({ phone: investors.phone, email: investors.email }).from(investors).where(eq(investors.id, order.investorId)).limit(1)
      : [];
    const [scheme] = order?.schemeCode
      ? await tx.select({ rules: nseSchemes.sipRules }).from(nseSchemes).where(and(eq(nseSchemes.tenantId, tenantId), eq(nseSchemes.schemeCode, order.schemeCode))).limit(1)
      : [];
    const [mandate] = order?.mandateId
      ? await tx.select({ amount: nseMandates.amount }).from(nseMandates).where(and(eq(nseMandates.tenantId, tenantId), eq(nseMandates.mandateId, order.mandateId))).limit(1)
      : [];
    return { creds: await getNseOrderSettings(tx, tenantId), order, client: client ?? null, rules: scheme?.rules ?? null, limit: mandate?.amount != null ? Number(mandate.amount) : null };
  });
  if (!pre.creds) return notEnabled;
  const bad = liveSipError(pre.order);
  if (bad) return bad;
  const o = pre.order!;
  const errors: string[] = [];
  if (!(amount > 0) || !Number.isInteger(amount)) errors.push("Enter the new amount in whole rupees.");
  if (amount === Number(o.amount)) errors.push("That is already the SIP's amount.");
  if (o.instalmentsPaid != null && o.instalmentsPaid < MIN_PAID_FOR_AMOUNT) errors.push(`NSE changes the amount only after ${MIN_PAID_FOR_AMOUNT} instalments; ${o.instalmentsPaid} have gone through.`);
  if (pre.limit != null && amount > pre.limit) errors.push(`The mandate covers ₹${pre.limit.toLocaleString("en-IN")} a debit. Register a bigger one first.`);
  errors.push(...sipRuleErrors(pre.rules, { frequency: o.frequency!, startDate: o.startDate!, amount, installments: o.installments!, physical: o.dematPhysical === "P" }));
  if (errors.length) return { ok: false, error: errors.join(" "), status: 400 };

  const digits = (pre.client?.phone ?? "").replace(/\D/g, "");
  const call = await nsePost(
    pre.creds,
    NSE_PATHS.xsipModify,
    xsipModifyPayload({ regNo: o.exchangeRef!, amount, mobile: digits.length >= 10 ? digits.slice(-10) : null, email: pre.client?.email?.trim() || null, remarks: "Amount changed at the client's request" })
  );
  if (!call.ok) return { ok: false, error: callError(call) };
  const ans = readModifyAnswer(call.body);
  if (!ans) return { ok: false, error: "NSE's answer could not be read. Check the SIP on NSE before trying again." };
  if (!ans.success) return { ok: false, error: ans.remark || "NSE did not take the new amount." };

  const order = await withTenant(tenantId, async (tx) => {
    const from = o.amount != null ? Number(o.amount) : null;
    const [row] = await tx
      .update(nseOrders)
      .set({ amount: String(amount), sipChanges: { ...(o.sipChanges ?? {}), amount: { from, to: amount, at: new Date().toISOString(), remark: ans.remark } }, updatedAt: new Date() })
      .where(and(eq(nseOrders.id, o.id), eq(nseOrders.tenantId, tenantId)))
      .returning();
    await recordAudit(tx, {
      tenantId,
      actorUserId: userId,
      action: "nse.sip.amount_changed",
      entityType: "investor",
      entityId: row.investorId,
      before: { amount: from },
      after: { orderId: row.id, regNo: row.exchangeRef, amount, remark: ans.remark },
    });
    return row;
  });
  return { ok: true, order };
}
