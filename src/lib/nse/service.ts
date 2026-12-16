/**
 * NSE MF Invest (NMF II) for a firm — the calls that place, cancel and follow
 * orders and mandates, find a client's UCC, and keep NSE's scheme list.
 *
 * Rules every function here keeps:
 *  - A call to NSE is made OUTSIDE any database transaction. The row is
 *    written first (status "submitting", our member reference on it), NSE is
 *    called, then the answer is written. A lost answer leaves "unknown", and
 *    the status sync finds the order again in NSE's reports by our reference —
 *    an order is never sent twice to find out.
 *  - Only the firm's own keys are used (lib/kyc/credentials.ts), and orders
 *    only when the firm has switched them on.
 *  - Every placement and cancellation writes the audit trail and an
 *    events_outbox row (nse.order_placed, nse.order_status_changed,
 *    nse.mandate_approved …) for the automations.
 */

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { withSystem, withTenant, type Tx } from "@/db/client";
import { investors } from "@/db/schema/investors";
import { nseMandates, nseOrders, nseSchemes, type NseOrderKind, type NseOrderStatus } from "@/db/schema/nse";
import { eventsOutbox } from "@/db/schema/outbox";
import { recordAudit } from "@/lib/audit";
import { getNseCredentials, getNseOrderSettings, noteNseState, type NseOrderSettings } from "@/lib/kyc/credentials";
import { nsePost, type NseCredentials, type NseHttpResult } from "@/lib/kyc/nse-client";
import {
  NSE_PATHS,
  addDaysIso,
  clientMasterPayload,
  dmyDash,
  firstRecord,
  indiaTodayIso,
  linkProductType,
  mandatePayload,
  mandateStatusFromReport,
  maskAccount,
  newMemberRef,
  orderCancelPayload,
  orderPayload,
  orderStatusFromReport,
  parseSchemeMaster,
  readCancelAnswer,
  readOrderAnswer,
  readRegAnswer,
  readReport,
  readUccMatch,
  validateMandate,
  validateOrder,
  validateXsip,
  xsipCancelPayload,
  xsipPayload,
  xsipStatusFromReport,
  isoFromNse,
  type MandateInput,
  type NseUccMatch,
  type XsipFrequency,
} from "./payloads";

const SYS = { roles: ["system"] };

export type Fail = { ok: false; error: string; status?: number };

function callError(r: Extract<NseHttpResult, { ok: false }>): string {
  if (r.kind === "auth") return "NSE refused the firm's login. Check the keys and that NSE has whitelisted this server's IP for the API user (Settings → Integrations).";
  if (r.kind === "network") return "NSE did not answer. Try again in a minute.";
  return r.message;
}

const notEnabled: Fail = { ok: false, error: "The firm has not switched on orders through NSE (Settings → Integrations → NSE MF Invest).", status: 400 };

// ─── UCC ────────────────────────────────────────────────────────────────────

/** Every UCC NSE holds for this PAN under the firm's member code. */
export async function findUccsByPan(tenantId: string, pan: string): Promise<{ ok: true; matches: NseUccMatch[] } | Fail> {
  const creds = await withTenant(tenantId, (tx) => getNseCredentials(tx, tenantId), SYS);
  if (!creds) return { ok: false, error: "Connect NSE MF Invest first (Settings → Integrations).", status: 400 };
  const r = await nsePost(creds, NSE_PATHS.clientMaster, clientMasterPayload({ pan }));
  if (!r.ok) return { ok: false, error: callError(r) };
  const rep = readReport(r.body);
  if (!rep.ok) return { ok: false, error: rep.error };
  const matches = rep.rows.map(readUccMatch).filter((m): m is NseUccMatch => !!m && (!m.pan || m.pan === pan));
  return { ok: true, matches };
}

/** The UCC's full record from NSE (bank account numbers included) — server side only. */
async function fetchUccRecord(creds: NseCredentials, clientCode: string): Promise<Record<string, unknown> | Fail> {
  const r = await nsePost(creds, NSE_PATHS.clientMaster, clientMasterPayload({ clientCode }));
  if (!r.ok) return { ok: false, error: callError(r) };
  const rep = readReport(r.body);
  if (!rep.ok) return { ok: false, error: rep.error };
  const row = rep.rows.find((x) => String(x.client_code ?? "").trim() === clientCode) ?? rep.rows[0];
  return row ?? { ok: false, error: `NSE has no client ${clientCode} under the firm's member code.` };
}

export async function uccDetails(tenantId: string, clientCode: string): Promise<{ ok: true; match: NseUccMatch } | Fail> {
  const creds = await withTenant(tenantId, (tx) => getNseCredentials(tx, tenantId), SYS);
  if (!creds) return { ok: false, error: "Connect NSE MF Invest first.", status: 400 };
  const rec = await fetchUccRecord(creds, clientCode);
  if ("ok" in rec && rec.ok === false) return rec as Fail;
  const match = readUccMatch(rec as Record<string, unknown>);
  return match ? { ok: true, match } : { ok: false, error: "NSE's answer had no client code." };
}

// ─── schemes ────────────────────────────────────────────────────────────────

export async function syncSchemes(tenantId: string): Promise<{ ok: true; count: number } | Fail> {
  const creds = await withTenant(tenantId, (tx) => getNseCredentials(tx, tenantId), SYS);
  if (!creds) return { ok: false, error: "Connect NSE MF Invest first.", status: 400 };
  const r = await nsePost(creds, NSE_PATHS.masterDownload, { file_type: "SCH" }, 180_000);
  const now = new Date().toISOString();
  let error: string | null = null;
  let rows: ReturnType<typeof parseSchemeMaster> = [];
  if (!r.ok) error = callError(r);
  else if (r.body && typeof r.body === "object") {
    const rep = readReport(r.body);
    error = rep.ok ? "NSE sent no scheme file" : rep.error;
  } else {
    try {
      rows = parseSchemeMaster(r.text);
      if (!rows.length) error = "NSE's scheme file was empty";
    } catch (e) {
      error = (e as Error).message;
    }
  }
  if (error) {
    await withTenant(tenantId, (tx) => noteNseState(tx, tenantId, { lastSchemeError: error, lastSchemeSyncAt: now }), SYS);
    return { ok: false, error };
  }
  await withTenant(tenantId, async (tx) => {
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500).map((x) => ({
        tenantId,
        schemeCode: x.schemeCode,
        schemeName: x.schemeName,
        amcCode: x.amcCode,
        isin: x.isin,
        purchaseAllowed: x.purchaseAllowed,
        redemptionAllowed: x.redemptionAllowed,
        sipAllowed: x.sipAllowed,
        minPurchase: x.minPurchase != null ? String(x.minPurchase) : null,
        additionalMinPurchase: x.additionalMinPurchase != null ? String(x.additionalMinPurchase) : null,
        maxPurchase: x.maxPurchase != null ? String(x.maxPurchase) : null,
        purchaseMultiple: x.purchaseMultiple != null ? String(x.purchaseMultiple) : null,
        raw: x.raw,
      }));
      await tx
        .insert(nseSchemes)
        .values(chunk)
        .onConflictDoUpdate({
          target: [nseSchemes.tenantId, nseSchemes.schemeCode],
          set: {
            schemeName: sql`excluded.scheme_name`,
            amcCode: sql`excluded.amc_code`,
            isin: sql`excluded.isin`,
            purchaseAllowed: sql`excluded.purchase_allowed`,
            redemptionAllowed: sql`excluded.redemption_allowed`,
            sipAllowed: sql`excluded.sip_allowed`,
            minPurchase: sql`excluded.min_purchase`,
            additionalMinPurchase: sql`excluded.additional_min_purchase`,
            maxPurchase: sql`excluded.max_purchase`,
            purchaseMultiple: sql`excluded.purchase_multiple`,
            raw: sql`excluded.raw`,
            updatedAt: new Date(),
          },
        });
    }
    await noteNseState(tx, tenantId, { lastSchemeSyncAt: now, lastSchemeCount: rows.length, lastSchemeError: null });
  }, SYS);
  return { ok: true, count: rows.length };
}

// ─── orders ─────────────────────────────────────────────────────────────────

export type NewOrder =
  | {
      kind: "purchase";
      schemeCode: string;
      buySellType: "FRESH" | "ADDITIONAL";
      amount: number;
      folioNo?: string | null;
      euin?: string | null;
    }
  | {
      kind: "redemption";
      schemeCode: string;
      amount?: number | null;
      units?: number | null;
      allUnits?: boolean;
      folioNo: string;
      euin?: string | null;
    }
  | {
      kind: "xsip";
      schemeCode: string;
      amount: number;
      frequency: XsipFrequency;
      startDate: string;
      installments: number;
      mandateId: string;
      firstOrderToday: boolean;
      folioNo?: string | null;
      euin?: string | null;
    };

type Client = { id: string; nseUccCode: string | null; phone: string | null; email: string | null; rmId: string | null };

/** EUIN for an order: typed → the client's RM's → the firm's default → the firm's principal. */
async function euinFor(tx: Tx, tenantId: string, client: Client, typed: string | null | undefined, s: NseOrderSettings): Promise<string | null> {
  if (typed && typed.trim()) return typed.trim().toUpperCase();
  const r = await tx.execute(sql`
    SELECT (SELECT NULLIF(btrim(u.euin), '') FROM users u WHERE u.id = ${client.rmId}::uuid AND u.tenant_id = ${tenantId}::uuid) AS rm_euin,
           (SELECT NULLIF(btrim(t.principal_euin), '') FROM tenants t WHERE t.id = ${tenantId}::uuid) AS firm_euin`);
  const row = r.rows[0] as { rm_euin?: string | null; firm_euin?: string | null } | undefined;
  return (row?.rm_euin || s.defaultEuin || row?.firm_euin || null)?.toUpperCase() ?? null;
}

const phone10 = (p: string | null) => {
  const d = (p ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : null;
};

export type OrderRow = typeof nseOrders.$inferSelect;

/**
 * Place an order or register an XSIP for one client. The caller has checked
 * the user's rights on the client.
 */
export async function placeOrder(
  tenantId: string,
  userId: string,
  clientId: string,
  o: NewOrder
): Promise<{ ok: true; order: OrderRow } | Fail> {
  const today = indiaTodayIso();
  const pre = await withTenant(tenantId, async (tx) => {
    const settings = await getNseOrderSettings(tx, tenantId);
    if (!settings) return notEnabled;
    const [client] = await tx
      .select({ id: investors.id, nseUccCode: investors.nseUccCode, phone: investors.phone, email: investors.email, rmId: investors.rmId })
      .from(investors)
      .where(and(eq(investors.id, clientId), eq(investors.tenantId, tenantId)))
      .limit(1);
    if (!client) return { ok: false as const, error: "Client not found", status: 404 };
    if (!client.nseUccCode) return { ok: false as const, error: "Link the client's NSE UCC first.", status: 400 };
    const [scheme] = await tx
      .select()
      .from(nseSchemes)
      .where(and(eq(nseSchemes.tenantId, tenantId), eq(nseSchemes.schemeCode, o.schemeCode)))
      .limit(1);
    if (!scheme) return { ok: false as const, error: "That scheme is not in NSE's scheme list for the firm. Refresh the list in Settings → Integrations.", status: 400 };
    if (o.kind === "purchase" && !scheme.purchaseAllowed) return { ok: false as const, error: "NSE does not allow purchases in this scheme.", status: 400 };
    if (o.kind === "redemption" && !scheme.redemptionAllowed) return { ok: false as const, error: "NSE does not allow redemptions in this scheme.", status: 400 };
    if (o.kind === "xsip" && !scheme.sipAllowed) return { ok: false as const, error: "NSE does not allow SIPs in this scheme.", status: 400 };
    if (o.kind === "xsip") {
      const [m] = await tx
        .select({ status: nseMandates.status })
        .from(nseMandates)
        .where(and(eq(nseMandates.tenantId, tenantId), eq(nseMandates.mandateId, o.mandateId), eq(nseMandates.clientCode, client.nseUccCode)))
        .limit(1);
      // A mandate registered outside the CRM is NSE's to judge; one we know must be approved.
      if (m && m.status !== "approved") return { ok: false as const, error: "That mandate is not approved yet.", status: 400 };
    }

    const euin = await euinFor(tx, tenantId, client, o.euin, settings);
    const ref = newMemberRef(o.kind === "purchase" ? "P" : o.kind === "redemption" ? "R" : "X");
    const common = {
      clientCode: client.nseUccCode,
      dematPhysical: settings.dematPhysical,
      euin,
      subBrokerArn: settings.subBrokerArn,
      subBrokerCode: settings.subBrokerCode,
      memberUniqueId: ref,
      mobile: phone10(client.phone),
      email: client.email,
    };

    let payload: unknown;
    let errors: string[];
    let path: string;
    if (o.kind === "xsip") {
      const x = {
        ...common,
        memberCode: settings.memberCode,
        amcCode: scheme.amcCode ?? "",
        schemeCode: scheme.schemeCode,
        amount: o.amount,
        frequency: o.frequency,
        startDate: o.startDate,
        installments: o.installments,
        mandateId: o.mandateId,
        firstOrderToday: o.firstOrderToday,
        folioNo: o.folioNo ?? null,
      };
      errors = validateXsip(x, today);
      payload = errors.length ? null : xsipPayload(x);
      path = NSE_PATHS.xsip;
    } else {
      const x = {
        ...common,
        kind: o.kind,
        schemeCode: scheme.schemeCode,
        buySellType: o.kind === "purchase" ? o.buySellType : undefined,
        amount: o.amount ?? null,
        units: o.kind === "redemption" ? o.units ?? null : null,
        allUnits: o.kind === "redemption" ? !!o.allUnits : false,
        folioNo: o.folioNo ?? null,
        remarks: "Placed from Aina CRM",
      };
      errors = validateOrder(x);
      if (o.kind === "purchase" && !errors.length) {
        const min = Number((o.buySellType === "ADDITIONAL" ? scheme.additionalMinPurchase : scheme.minPurchase) ?? 0);
        const max = Number(scheme.maxPurchase ?? 0);
        if (min > 0 && o.amount < min) errors.push(`The minimum for this scheme is ₹${min.toLocaleString("en-IN")}.`);
        if (max > 0 && o.amount > max) errors.push(`The maximum for this scheme is ₹${max.toLocaleString("en-IN")}.`);
      }
      payload = errors.length ? null : orderPayload(x);
      path = NSE_PATHS.order;
    }
    if (errors.length) return { ok: false as const, error: errors.join(" "), status: 400 };

    const [row] = await tx
      .insert(nseOrders)
      .values({
        tenantId,
        investorId: client.id,
        kind: o.kind,
        clientCode: client.nseUccCode,
        schemeCode: scheme.schemeCode,
        schemeName: scheme.schemeName,
        amcCode: scheme.amcCode,
        buySellType: o.kind === "purchase" ? o.buySellType : null,
        amount: o.kind === "redemption" ? (o.allUnits || o.units ? null : o.amount != null ? String(o.amount) : null) : String(o.amount),
        units: o.kind === "redemption" && !o.allUnits && o.units ? String(o.units) : null,
        allUnits: o.kind === "redemption" ? !!o.allUnits : false,
        folioNo: o.folioNo || null,
        dematPhysical: settings.dematPhysical,
        frequency: o.kind === "xsip" ? o.frequency : null,
        startDate: o.kind === "xsip" ? o.startDate : null,
        installments: o.kind === "xsip" ? o.installments : null,
        mandateId: o.kind === "xsip" ? o.mandateId : null,
        firstOrderToday: o.kind === "xsip" ? o.firstOrderToday : false,
        euin,
        memberUniqueId: ref,
        status: "submitting",
        request: payload as object,
        placedBy: userId,
      })
      .returning();
    return { ok: true as const, row, settings, payload, path };
  });
  if (!pre.ok) return pre;

  const call = await nsePost(pre.settings, pre.path, pre.payload);
  const answer = call.ok ? (pre.row.kind === "xsip" ? readRegAnswer(call.body) : readOrderAnswer(call.body)) : null;

  let status: NseOrderStatus;
  let error: string | null = null;
  if (!call.ok) {
    // Refused at the door (keys / IP) or a 4xx: nothing was placed. A timeout
    // or a 5xx may have been placed — the status sync will find out.
    status = call.kind === "auth" || (call.kind === "http" && (call.status ?? 500) < 500) ? "rejected" : "unknown";
    error = callError(call);
  } else if (!answer) {
    status = "unknown";
    error = "NSE's answer could not be read; the status check will look the order up.";
  } else if (answer.success) {
    status = "placed";
  } else {
    status = "rejected";
    error = answer.remark ?? answer.status ?? "NSE did not accept the order";
  }

  const order = await withTenant(tenantId, async (tx) => {
    const [row] = await tx
      .update(nseOrders)
      .set({
        status,
        exchangeRef: answer?.ref ?? null,
        exchangeStatus: answer?.status ?? null,
        exchangeRemark: answer?.remark ?? null,
        error,
        response: call.ok ? (call.body as object) : { error: call.message, kind: call.kind, status: call.status ?? null },
        placedAt: status === "placed" ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(and(eq(nseOrders.id, pre.row.id), eq(nseOrders.tenantId, tenantId)))
      .returning();
    await recordAudit(tx, {
      tenantId,
      actorUserId: userId,
      action: `nse.${row.kind}.${status === "placed" ? "placed" : status}`,
      entityType: "investor",
      entityId: row.investorId,
      after: { orderId: row.id, scheme: row.schemeCode, amount: row.amount, units: row.units, allUnits: row.allUnits, exchangeRef: row.exchangeRef, status, error },
    });
    if (status === "placed" && row.investorId) {
      await tx.insert(eventsOutbox).values({
        tenantId,
        kind: "nse.order_placed",
        entityType: "investor",
        entityId: row.investorId,
        after: { orderId: row.id, kind: row.kind, schemeCode: row.schemeCode, schemeName: row.schemeName, amount: row.amount, exchangeRef: row.exchangeRef },
        meta: { actorUserId: userId },
      });
    }
    return row;
  });

  // The client authorises (and, for a purchase, pays) through NSE's link —
  // fetch it now so the RM can share it at once. A miss is not an error.
  if (order.status === "placed" && order.exchangeRef) {
    const link = await fetchAuthLink(pre.settings, order.kind, order.exchangeRef);
    if (link) {
      await withTenant(tenantId, (tx) => tx.update(nseOrders).set({ authLink: link, updatedAt: new Date() }).where(eq(nseOrders.id, order.id)));
      order.authLink = link;
    }
  }
  return { ok: true, order };
}

async function fetchAuthLink(creds: NseCredentials, kind: NseOrderKind | "mandate", ref: string): Promise<string | null> {
  const r = await nsePost(creds, NSE_PATHS.getLink, { productType: linkProductType(kind), productRefId: ref });
  if (!r.ok || !r.body || typeof r.body !== "object") return null;
  const link = String((r.body as Record<string, unknown>).firstHolderLink ?? "").trim();
  return link || null;
}

async function loadOrder(tx: Tx, tenantId: string, orderId: string) {
  const [row] = await tx.select().from(nseOrders).where(and(eq(nseOrders.id, orderId), eq(nseOrders.tenantId, tenantId))).limit(1);
  return row ?? null;
}

/** The client's authorisation / payment link for an order, fetched again. */
export async function orderLink(tenantId: string, orderId: string): Promise<{ ok: true; link: string } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => ({ creds: await getNseOrderSettings(tx, tenantId), order: await loadOrder(tx, tenantId, orderId) }));
  if (!pre.creds) return notEnabled;
  if (!pre.order?.exchangeRef) return { ok: false, error: "NSE has not given this order a number yet.", status: 400 };
  const link = await fetchAuthLink(pre.creds, pre.order.kind, pre.order.exchangeRef);
  if (!link) return { ok: false, error: "NSE has no link for this order (it may already be authorised)." };
  await withTenant(tenantId, (tx) => tx.update(nseOrders).set({ authLink: link, updatedAt: new Date() }).where(eq(nseOrders.id, orderId)));
  return { ok: true, link };
}

/** Ask NSE to send its authorisation email / SMS to the client again. */
export async function resendAuthorisation(tenantId: string, kind: NseOrderKind | "mandate", ref: string): Promise<{ ok: true } | Fail> {
  const creds = await withTenant(tenantId, (tx) => getNseOrderSettings(tx, tenantId));
  if (!creds) return notEnabled;
  const r = await nsePost(creds, NSE_PATHS.resendComm, { productType: linkProductType(kind), productRefId: ref });
  if (!r.ok) return { ok: false, error: callError(r) };
  const b = (r.body ?? {}) as Record<string, unknown>;
  if (String(b.response_status ?? "").toUpperCase() !== "S") return { ok: false, error: String(b.error_remark ?? "NSE did not resend it").trim() || "NSE did not resend it" };
  return { ok: true };
}

export async function resendOrderAuthorisation(tenantId: string, orderId: string): Promise<{ ok: true } | Fail> {
  const order = await withTenant(tenantId, (tx) => loadOrder(tx, tenantId, orderId));
  if (!order?.exchangeRef) return { ok: false, error: "NSE has not given this order a number yet.", status: 400 };
  return resendAuthorisation(tenantId, order.kind, order.exchangeRef);
}

/** Cancel an order (ORDER_CAN) or an XSIP (XSIP_CAN). */
export async function cancelOrder(
  tenantId: string,
  userId: string,
  orderId: string,
  reason: { code?: string; text?: string }
): Promise<{ ok: true; order: OrderRow } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => ({ creds: await getNseOrderSettings(tx, tenantId), order: await loadOrder(tx, tenantId, orderId) }));
  if (!pre.creds) return notEnabled;
  const o = pre.order;
  if (!o) return { ok: false, error: "Order not found", status: 404 };
  if (!o.exchangeRef) return { ok: false, error: "NSE has not given this order a number, so there is nothing to cancel there.", status: 400 };
  if (o.status === "cancelled" || o.status === "rejected" || o.status === "invalid") return { ok: false, error: "This order is already closed.", status: 400 };

  const payload =
    o.kind === "xsip"
      ? xsipCancelPayload(o.clientCode, o.exchangeRef, reason.code ?? "13", reason.text ?? "")
      : orderCancelPayload(o.clientCode, o.exchangeRef, reason.text || "Cancelled from Aina CRM");
  const call = await nsePost(pre.creds, o.kind === "xsip" ? NSE_PATHS.xsipCancel : NSE_PATHS.orderCancel, payload);
  if (!call.ok) return { ok: false, error: callError(call) };
  const a = readCancelAnswer(call.body);
  if (!a?.success) return { ok: false, error: a?.remark || "NSE did not cancel it." };

  const order = await withTenant(tenantId, async (tx) => {
    const [row] = await tx
      .update(nseOrders)
      .set({ status: "cancelled", exchangeStatus: a.status, exchangeRemark: a.remark, updatedAt: new Date() })
      .where(eq(nseOrders.id, o.id))
      .returning();
    await recordAudit(tx, {
      tenantId,
      actorUserId: userId,
      action: `nse.${o.kind}.cancelled`,
      entityType: "investor",
      entityId: o.investorId,
      before: { status: o.status },
      after: { orderId: o.id, exchangeRef: o.exchangeRef, reason },
    });
    if (o.investorId) await tx.insert(eventsOutbox).values({
      tenantId,
      kind: "nse.order_status_changed",
      entityType: "investor",
      entityId: o.investorId,
      before: { status: o.status },
      after: { orderId: o.id, kind: o.kind, status: "cancelled", schemeName: o.schemeName },
      meta: { actorUserId: userId },
    });
    return row;
  });
  return { ok: true, order };
}

// ─── mandates ───────────────────────────────────────────────────────────────

export type NewMandate = {
  amount: number;
  mandateType: "X" | "E";
  startDate: string;
  endDate: string;
  /** A bank registered on the UCC (1–5), read from NSE on the server … */
  bankIndex?: number | null;
  /** … or typed. */
  accountNo?: string | null;
  accountType?: "SB" | "CB" | "NE" | "NO";
  ifsc?: string | null;
};

export type MandateRow = typeof nseMandates.$inferSelect;

export async function registerMandate(
  tenantId: string,
  userId: string,
  clientId: string,
  m: NewMandate
): Promise<{ ok: true; mandate: MandateRow; link: string | null } | Fail> {
  const today = indiaTodayIso();
  const pre = await withTenant(tenantId, async (tx) => {
    const settings = await getNseOrderSettings(tx, tenantId);
    const [client] = await tx
      .select({ id: investors.id, nseUccCode: investors.nseUccCode })
      .from(investors)
      .where(and(eq(investors.id, clientId), eq(investors.tenantId, tenantId)))
      .limit(1);
    return { settings, client };
  });
  if (!pre.settings) return notEnabled;
  if (!pre.client) return { ok: false, error: "Client not found", status: 404 };
  const clientCode = pre.client.nseUccCode;
  if (!clientCode) return { ok: false, error: "Link the client's NSE UCC first.", status: 400 };

  let accountNo = (m.accountNo ?? "").replace(/\s+/g, "");
  let accountType = m.accountType ?? "SB";
  let ifsc = (m.ifsc ?? "").toUpperCase();
  let bankName: string | null = null;
  if (m.bankIndex) {
    const rec = await fetchUccRecord(pre.settings, clientCode);
    if ("ok" in rec && rec.ok === false) return rec as Fail;
    const r = rec as Record<string, unknown>;
    accountNo = String(r[`account_no_${m.bankIndex}`] ?? "").trim();
    accountType = (String(r[`account_type_${m.bankIndex}`] ?? "").trim() || "SB") as NewMandate["accountType"] & string;
    ifsc = String(r[`ifsc_code_${m.bankIndex}`] ?? "").trim().toUpperCase();
    bankName = String(r[`bank_name_${m.bankIndex}`] ?? "").trim() || null;
    if (!accountNo) return { ok: false, error: "That bank is not on the client's NSE record.", status: 400 };
  }

  const input: MandateInput = {
    clientCode,
    amount: m.amount,
    mandateType: m.mandateType,
    accountNo,
    accountType: (["SB", "CB", "NE", "NO"].includes(accountType) ? accountType : "SB") as MandateInput["accountType"],
    ifsc,
    startDate: m.startDate,
    endDate: m.endDate,
    memberMandateNo: newMemberRef("M"),
  };
  const errors = validateMandate(input, today);
  if (errors.length) return { ok: false, error: errors.join(" "), status: 400 };

  const [row] = await withTenant(tenantId, (tx) =>
    tx
      .insert(nseMandates)
      .values({
        tenantId,
        investorId: clientId,
        clientCode,
        memberMandateNo: input.memberMandateNo,
        mandateType: input.mandateType,
        amount: String(input.amount),
        accountMasked: maskAccount(accountNo),
        accountType: input.accountType,
        ifsc,
        bankName,
        startDate: input.startDate,
        endDate: input.endDate,
        status: "submitting",
        createdBy: userId,
      })
      .returning()
  );

  const call = await nsePost(pre.settings, NSE_PATHS.mandate, mandatePayload(input));
  const a = call.ok ? readRegAnswer(call.body) : null;
  const status: MandateRow["status"] = !call.ok
    ? call.kind === "auth" || (call.kind === "http" && (call.status ?? 500) < 500)
      ? "failed"
      : "unknown"
    : !a
      ? "unknown"
      : a.success
        ? "pending"
        : "failed";
  const remark = !call.ok ? callError(call) : a ? a.remark : "NSE's answer could not be read; the status check will look it up.";

  const mandate = await withTenant(tenantId, async (tx) => {
    const [u] = await tx
      .update(nseMandates)
      .set({ status, mandateId: a?.ref ?? null, exchangeStatus: a?.status ?? null, remark, updatedAt: new Date() })
      .where(eq(nseMandates.id, row.id))
      .returning();
    await recordAudit(tx, {
      tenantId,
      actorUserId: userId,
      action: `nse.mandate.${status === "pending" ? "registered" : status}`,
      entityType: "investor",
      entityId: clientId,
      after: { mandateRowId: u.id, mandateId: u.mandateId, amount: u.amount, type: u.mandateType, account: u.accountMasked, status, remark },
    });
    if (status === "pending") {
      await tx
        .update(investors)
        .set({ mandateStatus: "pending" })
        .where(and(eq(investors.id, clientId), eq(investors.tenantId, tenantId), sql`COALESCE(${investors.mandateStatus}, 'none') <> 'active'`));
    }
    return u;
  });

  const link = mandate.status === "pending" && mandate.mandateId && mandate.mandateType === "E" ? await fetchAuthLink(pre.settings, "mandate", mandate.mandateId) : null;
  return { ok: true, mandate, link };
}

export async function mandateLink(tenantId: string, mandateRowId: string): Promise<{ ok: true; link: string } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => {
    const [m] = await tx.select().from(nseMandates).where(and(eq(nseMandates.id, mandateRowId), eq(nseMandates.tenantId, tenantId))).limit(1);
    return { creds: await getNseOrderSettings(tx, tenantId), m };
  });
  if (!pre.creds) return notEnabled;
  if (!pre.m?.mandateId) return { ok: false, error: "NSE has not given this mandate a number yet.", status: 400 };
  const link = await fetchAuthLink(pre.creds, "mandate", pre.m.mandateId);
  return link ? { ok: true, link } : { ok: false, error: "NSE has no link for this mandate (it may already be authorised)." };
}

// ─── status sync ────────────────────────────────────────────────────────────

/** Orders still waiting on NSE: placed, or whose answer was lost, in the last 30 days. */
async function openOrders(tx: Tx, tenantId: string, onlyInvestor?: string): Promise<OrderRow[]> {
  return tx
    .select()
    .from(nseOrders)
    .where(
      and(
        eq(nseOrders.tenantId, tenantId),
        inArray(nseOrders.status, ["submitting", "unknown", "placed"]),
        sql`${nseOrders.createdAt} > now() - interval '30 days'`,
        sql`(${nseOrders.status} <> 'submitting' OR ${nseOrders.createdAt} < now() - interval '5 minutes')`,
        onlyInvestor ? eq(nseOrders.investorId, onlyInvestor) : undefined
      )
    )
    .orderBy(desc(nseOrders.createdAt))
    .limit(500);
}

type Change = { order: OrderRow; patch: Partial<OrderRow> };

function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

/** Read NSE's reports for the open orders and record what changed. */
export async function syncOrders(tenantId: string, onlyInvestor?: string): Promise<{ ok: true; checked: number; changed: number } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => ({ creds: await getNseOrderSettings(tx, tenantId), open: await openOrders(tx, tenantId, onlyInvestor) }), SYS);
  if (!pre.creds) return notEnabled;
  if (!pre.open.length) return { ok: true, checked: 0, changed: 0 };
  const creds = pre.creds;
  const today = indiaTodayIso();
  const changes: Change[] = [];
  let lastError: string | null = null;

  // Purchase / redemption: ORDER_STATUS (final), else PROV_ORDERS (today's),
  // by our reference — 50 per call, in 7-day windows (NSE's limits).
  const trades = pre.open.filter((o) => o.kind !== "xsip");
  for (const batch of chunks(trades, 50)) {
    const oldest = batch.reduce((m, o) => (o.createdAt < m ? o.createdAt : m), batch[0].createdAt);
    const from = indiaTodayIso(oldest);
    const windowFrom = from < addDaysIso(today, -6) ? addDaysIso(today, -6) : from;
    const ids = batch.map((o) => o.memberUniqueId).join(",");
    const found = new Map<string, Record<string, unknown>>();
    for (const path of [NSE_PATHS.orderStatus, NSE_PATHS.provOrders]) {
      const missing = batch.filter((o) => !found.has(o.memberUniqueId));
      if (!missing.length) break;
      const r = await nsePost(creds, path, {
        from_date: windowFrom,
        to_date: today,
        trans_type: "ALL",
        order_type: "ALL",
        sub_order_type: "ALL",
        client_code: "",
        order_status: "",
        settlement_type: "",
        order_ids: "",
        member_unique_ids: missing.map((o) => o.memberUniqueId).join(",") || ids,
        date_type: "REQUEST DATE",
      });
      if (!r.ok) {
        lastError = callError(r);
        if (r.kind === "auth") break;
        continue;
      }
      const rep = readReport(r.body);
      if (!rep.ok) {
        lastError = rep.error;
        continue;
      }
      for (const row of rep.rows) {
        const uid = String(row.member_unique_id ?? "").trim();
        if (uid && !found.has(uid)) found.set(uid, { ...row, __final: path === NSE_PATHS.orderStatus });
      }
    }
    for (const o of batch) {
      const row = found.get(o.memberUniqueId);
      if (!row) continue;
      const ref = String(row.order_id ?? "").trim() || o.exchangeRef;
      const exStatus = String(row.order_status ?? "").trim() || null;
      const exRemark = String(row.order_remark ?? "").trim() || null;
      const mapped = row.__final ? orderStatusFromReport(exStatus) : null;
      const next: NseOrderStatus = mapped ?? "placed";
      if (next !== o.status || ref !== o.exchangeRef || exStatus !== o.exchangeStatus || exRemark !== o.exchangeRemark) {
        changes.push({
          order: o,
          patch: { status: next, exchangeRef: ref, exchangeStatus: exStatus, exchangeRemark: exRemark, placedAt: o.placedAt ?? new Date(), error: next === "placed" || next === "accepted" ? null : o.error },
        });
      }
    }
  }

  // XSIP: XSIP_REG_REPORT by registration number, else by our reference.
  const xsips = pre.open.filter((o) => o.kind === "xsip");
  for (const batch of chunks(xsips, 50)) {
    const withRef = batch.filter((o) => o.exchangeRef);
    const body = withRef.length === batch.length
      ? { xsip_reg_id: withRef.map((o) => o.exchangeRef).join(","), client_code: "", from_date: "", to_date: "", member_unique_ids: "" }
      : { xsip_reg_id: "", client_code: "", from_date: dmyDash(addDaysIso(today, -30)), to_date: dmyDash(today), member_unique_ids: batch.map((o) => o.memberUniqueId).join(",") };
    const r = await nsePost(creds, NSE_PATHS.xsipReport, body);
    if (!r.ok) {
      lastError = callError(r);
      if (r.kind === "auth") break;
      continue;
    }
    const rep = readReport(r.body);
    if (!rep.ok) {
      lastError = rep.error;
      continue;
    }
    for (const o of batch) {
      const row = rep.rows.find(
        (x) => (o.exchangeRef && String(x.xsip_registration_no ?? "").trim() === o.exchangeRef) || String(x.member_unique_id ?? "").trim() === o.memberUniqueId
      );
      if (!row) continue;
      const ref = String(row.xsip_registration_no ?? "").trim() || o.exchangeRef;
      const exStatus = String(row.status ?? "").trim() || null;
      const exRemark = String(row.exchange_remark ?? "").trim() || null;
      const next = xsipStatusFromReport(exStatus) ?? "placed";
      if (next !== o.status || ref !== o.exchangeRef || exStatus !== o.exchangeStatus) {
        changes.push({ order: o, patch: { status: next, exchangeRef: ref, exchangeStatus: exStatus, exchangeRemark: exRemark, placedAt: o.placedAt ?? new Date() } });
      }
    }
  }

  const now = new Date();
  await withTenant(tenantId, async (tx) => {
    for (const o of pre.open) {
      const c = changes.find((x) => x.order.id === o.id);
      await tx
        .update(nseOrders)
        .set({ ...(c?.patch ?? {}), lastSyncedAt: now, updatedAt: now })
        .where(eq(nseOrders.id, o.id));
      if (c && c.patch.status && c.patch.status !== o.status && o.investorId) {
        await tx.insert(eventsOutbox).values({
          tenantId,
          kind: "nse.order_status_changed",
          entityType: "investor",
          entityId: o.investorId,
          before: { status: o.status },
          after: { orderId: o.id, kind: o.kind, status: c.patch.status, exchangeStatus: c.patch.exchangeStatus, exchangeRemark: c.patch.exchangeRemark, schemeName: o.schemeName },
          meta: { trigger: onlyInvestor ? "manual" : "sync" },
        });
      }
    }
    await noteNseState(tx, tenantId, { lastOrderSyncAt: now.toISOString(), ...(lastError ? { lastError, lastErrorAt: now.toISOString() } : {}) });
  }, SYS);
  return { ok: true, checked: pre.open.length, changed: changes.filter((c) => c.patch.status !== c.order.status).length };
}

/** Mandates waiting on the bank: MANDATE_STATUS by our numbers. Approved → the client's mandate is active. */
export async function syncMandates(tenantId: string, onlyInvestor?: string): Promise<{ ok: true; checked: number; changed: number } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => ({
    creds: await getNseOrderSettings(tx, tenantId),
    open: await tx
      .select()
      .from(nseMandates)
      .where(
        and(
          eq(nseMandates.tenantId, tenantId),
          inArray(nseMandates.status, ["submitting", "unknown", "pending"]),
          sql`${nseMandates.createdAt} > now() - interval '120 days'`,
          onlyInvestor ? eq(nseMandates.investorId, onlyInvestor) : undefined
        )
      )
      .limit(500),
  }), SYS);
  if (!pre.creds) return notEnabled;
  if (!pre.open.length) return { ok: true, checked: 0, changed: 0 };
  let changed = 0;
  const found = new Map<string, Record<string, unknown>>();
  for (const batch of chunks(pre.open, 50)) {
    const r = await nsePost(pre.creds, NSE_PATHS.mandateStatus, {
      mandate_id: "",
      client_code: "",
      from_date: "",
      to_date: "",
      memberMandateIds: batch.map((m) => m.memberMandateNo).join(","),
    });
    if (!r.ok) {
      if (r.kind === "auth") break;
      continue;
    }
    const rep = readReport(r.body);
    if (!rep.ok) continue;
    for (const row of rep.rows) {
      const k = String(row.memberMandateId ?? row.member_mandate_id ?? "").trim();
      if (k) found.set(k, row);
    }
  }
  const now = new Date();
  await withTenant(tenantId, async (tx) => {
    for (const m of pre.open) {
      const row = found.get(m.memberMandateNo);
      if (!row) {
        await tx.update(nseMandates).set({ lastSyncedAt: now }).where(eq(nseMandates.id, m.id));
        continue;
      }
      const exStatus = String(row.status ?? "").trim() || null;
      const next = mandateStatusFromReport(exStatus) ?? m.status;
      const umrn = String(row.umrnNo ?? "").trim() || m.umrn;
      const mandateId = String(row.mandateId ?? "").trim() || m.mandateId;
      await tx
        .update(nseMandates)
        .set({
          status: next,
          exchangeStatus: exStatus,
          umrn,
          mandateId,
          bankName: String(row.bankName ?? "").trim() || m.bankName,
          remark: String(row.remarks ?? "").trim() || m.remark,
          lastSyncedAt: now,
          updatedAt: now,
        })
        .where(eq(nseMandates.id, m.id));
      if (next === m.status) continue;
      changed++;
      if (next === "approved" && m.investorId) {
        // The client record's mandate fields follow NSE: active, the UMRN, the limit.
        await tx
          .update(investors)
          .set({ mandateStatus: "active", mandateRefNo: umrn ?? mandateId, mandateAmount: m.amount })
          .where(and(eq(investors.id, m.investorId), eq(investors.tenantId, tenantId)));
        await recordAudit(tx, {
          tenantId,
          actorType: "system",
          action: "nse.mandate.approved",
          entityType: "investor",
          entityId: m.investorId,
          after: { mandateId, umrn, amount: m.amount, approvedOn: isoFromNse(row.approvedDate) },
        });
      }
      if (m.investorId) await tx.insert(eventsOutbox).values({
        tenantId,
        kind: next === "approved" ? "nse.mandate_approved" : "nse.mandate_status_changed",
        entityType: "investor",
        entityId: m.investorId,
        before: { status: m.status },
        after: { mandateRowId: m.id, mandateId, status: next, umrn, remark: row.remarks ?? null },
        meta: {},
      });
    }
  }, SYS);
  return { ok: true, checked: pre.open.length, changed };
}

// ─── the worker's runs ──────────────────────────────────────────────────────

async function firmsWithOrders(): Promise<string[]> {
  return withSystem(async (tx: Tx) => {
    const r = await tx.execute(sql`
      SELECT ti.tenant_id FROM tenant_integrations ti JOIN tenants t ON t.id = ti.tenant_id
       WHERE ti.provider = 'nse_mf' AND ti.user_id IS NULL AND ti.is_active
         AND t.status IN ('active', 'trial')`);
    return (r.rows as Array<{ tenant_id: string }>).map((x) => String(x.tenant_id));
  });
}

/** Through the day: every firm with orders on — open orders and pending mandates. */
export async function runNseStatusSync(): Promise<{ tenants: number; orders: number; changed: number; failedTenants: string[] }> {
  const ids = await firmsWithOrders();
  let orders = 0;
  let changed = 0;
  const failedTenants: string[] = [];
  for (const tenantId of ids) {
    try {
      const on = await withTenant(tenantId, (tx) => getNseOrderSettings(tx, tenantId), SYS);
      if (!on) continue;
      const a = await syncOrders(tenantId);
      const b = await syncMandates(tenantId);
      if (a.ok) {
        orders += a.checked;
        changed += a.changed;
      } else failedTenants.push(tenantId);
      if (b.ok) changed += b.changed;
    } catch (err) {
      console.error(`[nse-sync] tenant ${tenantId} failed:`, (err as Error)?.message);
      failedTenants.push(tenantId);
    }
  }
  return { tenants: ids.length, orders, changed, failedTenants };
}

/** Daily: NSE's scheme list for every firm with orders on. */
export async function runNseSchemeSync(): Promise<{ tenants: number; schemes: number; failedTenants: string[] }> {
  const ids = await firmsWithOrders();
  let schemes = 0;
  const failedTenants: string[] = [];
  for (const tenantId of ids) {
    try {
      const on = await withTenant(tenantId, (tx) => getNseOrderSettings(tx, tenantId), SYS);
      if (!on) continue;
      const r = await syncSchemes(tenantId);
      if (r.ok) schemes += r.count;
      else failedTenants.push(tenantId);
    } catch (err) {
      console.error(`[nse-schemes] tenant ${tenantId} failed:`, (err as Error)?.message);
      failedTenants.push(tenantId);
    }
  }
  return { tenants: ids.length, schemes, failedTenants };
}

// ─── connection test ────────────────────────────────────────────────────────

/**
 * Prove the keys and the whitelisted IP with a harmless report call
 * (today's orders) — works in UAT and Live, unlike the KYC check.
 */
export async function testNseLogin(creds: NseCredentials): Promise<{ ok: true } | (Fail & { kind?: string })> {
  const today = indiaTodayIso();
  const r = await nsePost(creds, NSE_PATHS.provOrders, {
    from_date: today,
    to_date: today,
    trans_type: "ALL",
    order_type: "ALL",
    sub_order_type: "ALL",
    client_code: "",
    order_status: "",
    settlement_type: "",
    order_ids: "",
    member_unique_ids: "",
    date_type: "REQUEST DATE",
  });
  if (!r.ok) return { ok: false, error: r.message, kind: r.kind };
  const rep = readReport(r.body);
  if (!rep.ok && /author|forbidden|login|ip address/i.test(rep.error)) return { ok: false, error: rep.error, kind: "auth" };
  return { ok: true };
}

export { firstRecord };
