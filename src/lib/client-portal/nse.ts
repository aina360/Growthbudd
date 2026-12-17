/**
 * The client login's NSE orders: what the client sees, and the orders they
 * place themself (execution-only). Every NSE call is the staff side's own
 * (lib/nse/service.ts), so a client's order is the same row, sync, reminders
 * and follow-through as one placed by the RM — only `placed_via` differs.
 * Server only.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { withTenant } from "@/db/client";
import { createNotification } from "@/lib/notifications/create";
import { getNseOrderSettings } from "@/lib/kyc/credentials";
import { orderLink, payForOrders, placeOrder, type NewOrder, type OrderRow } from "@/lib/nse/service";
import { rowsOf, firstOf } from "./rows";
import {
  CLIENT_NSE_KINDS,
  CLIENT_NSE_KIND_LABEL,
  DEFAULT_CLIENT_NSE,
  checkClientOrder,
  clientOrderView,
  isDirectPlan,
  type ClientNseKind,
  type ClientNseSettings,
  type ClientOrderView,
} from "./nse-core";

type Num = string | number | null;

export async function loadClientNseSettings(tx: Tx, tenantId: string): Promise<ClientNseSettings> {
  const r = await tx.execute(sql`SELECT nse_orders, nse_kinds, nse_max_amount FROM client_portal_settings WHERE tenant_id = ${tenantId}::uuid`);
  const x = firstOf<{ nse_orders: boolean; nse_kinds: string[] | null; nse_max_amount: Num }>(r);
  if (!x) return DEFAULT_CLIENT_NSE;
  const kinds = (x.nse_kinds ?? []).filter((k): k is ClientNseKind => (CLIENT_NSE_KINDS as readonly string[]).includes(k));
  return { enabled: !!x.nse_orders, kinds, maxAmount: Number(x.nse_max_amount ?? DEFAULT_CLIENT_NSE.maxAmount) };
}

export async function saveClientNseSettings(tx: Tx, tenantId: string, s: ClientNseSettings, userId: string): Promise<void> {
  const kinds = `{${s.kinds.join(",")}}`;
  await tx.execute(sql`
    INSERT INTO client_portal_settings (tenant_id, enabled, nse_orders, nse_kinds, nse_max_amount, updated_by, updated_at)
    VALUES (${tenantId}::uuid, false, ${s.enabled}, ${kinds}::text[], ${s.maxAmount}, ${userId}::uuid, now())
    ON CONFLICT (tenant_id) DO UPDATE SET nse_orders = EXCLUDED.nse_orders, nse_kinds = EXCLUDED.nse_kinds,
      nse_max_amount = EXCLUDED.nse_max_amount, updated_by = EXCLUDED.updated_by, updated_at = now()`);
}

export type ClientNseOrder = {
  id: string;
  kind: string;
  schemeName: string | null;
  amount: number | null;
  units: number | null;
  allUnits: boolean;
  frequency: string | null;
  startDate: string | null;
  nextDueDate: string | null;
  instalmentsPaid: number | null;
  allottedUnits: number | null;
  payoutAmount: number | null;
  payoutOn: string | null;
  exchangeRef: string | null;
  placedAt: string | null;
  byClient: boolean;
  view: ClientOrderView;
};

export type ClientMandate = { mandateId: string; amount: number; bank: string | null };
export type ClientHolding = { key: string; folioNo: string; schemeName: string; units: number | null; value: number | null; nseSchemeCode: string | null };

export type ClientNse = {
  /** The firm has NSE orders switched on and lets clients place some. */
  open: boolean;
  settings: ClientNseSettings;
  hasUcc: boolean;
  mayAct: boolean;
  firmName: string;
  orders: ClientNseOrder[];
  mandates: ClientMandate[];
  holdings: ClientHolding[];
  risk: { profile: string | null; provisional: boolean };
};

/** Everything the Orders page needs for one family member. One query at a time on `tx`. */
export async function loadClientNse(tx: Tx, tenantId: string, investorId: string, mayAct: boolean, firmName: string): Promise<ClientNse> {
  const settings = await loadClientNseSettings(tx, tenantId);
  const nse = await getNseOrderSettings(tx, tenantId);
  const inv = firstOf<{ nse_ucc_code: string | null; risk_profile: string | null; risk_profile_provisional: boolean }>(
    await tx.execute(sql`SELECT nse_ucc_code, risk_profile, risk_profile_provisional FROM investors WHERE id = ${investorId}::uuid`)
  );
  const ucc = inv?.nse_ucc_code ?? null;
  const orders = rowsOf<{
    id: string; kind: string; scheme_name: string | null; amount: Num; units: Num; all_units: boolean; frequency: string | null;
    start_date: string | null; next_due_date: string | null; instalments_paid: number | null; allotted_units: Num; payout_amount: Num;
    payout_on: string | null; exchange_ref: string | null; placed_at: string | null; placed_via: string | null; status: string;
    payment_status: string | null; payment_link: string | null;
  }>(
    await tx.execute(sql`
      SELECT id, kind, scheme_name, amount, units, all_units, frequency, start_date::text, next_due_date::text, instalments_paid,
             allotted_units, payout_amount, payout_on::text, exchange_ref, COALESCE(placed_at, created_at)::text AS placed_at,
             placed_via, status, payment_status, payment_link
        FROM nse_orders
       WHERE investor_id = ${investorId}::uuid
       ORDER BY created_at DESC
       LIMIT 60`)
  );
  const n = (v: Num) => (v == null || v === "" ? null : Number(v));
  const mandates = ucc
    ? rowsOf<{ mandate_id: string; amount: Num; bank_name: string | null; account_masked: string | null }>(
        await tx.execute(sql`
          SELECT mandate_id, amount, bank_name, account_masked FROM nse_mandates
           WHERE client_code = ${ucc} AND status = 'approved' AND mandate_id IS NOT NULL
           ORDER BY amount DESC`)
      ).map((m) => ({ mandateId: m.mandate_id, amount: Number(m.amount ?? 0), bank: [m.bank_name, m.account_masked].filter(Boolean).join(" · ") || null }))
    : [];
  // Holdings the client could withdraw from: each folio's schemes, matched to NSE's list by ISIN.
  const folioRows = rowsOf<{ folio_number: string; schemes: Array<{ schemeName?: string; isin?: string; units?: number; value?: number }> | null }>(
    await tx.execute(sql`SELECT folio_number, schemes FROM folios WHERE investor_id = ${investorId}::uuid AND closed_at IS NULL`)
  );
  const isins = new Set<string>();
  for (const f of folioRows) for (const s of f.schemes ?? []) if (s?.isin) isins.add(s.isin);
  const codeByIsin = new Map<string, string>();
  if (isins.size) {
    const list = [...isins];
    for (const r of rowsOf<{ isin: string; scheme_code: string }>(
      await tx.execute(sql`
        SELECT DISTINCT ON (isin) isin, scheme_code FROM nse_schemes
         WHERE tenant_id = ${tenantId}::uuid AND redemption_allowed AND isin IN (${sql.join(list.map((i) => sql`${i}`), sql`, `)})
         ORDER BY isin, min_purchase NULLS LAST, scheme_code`)
    ))
      codeByIsin.set(r.isin, r.scheme_code);
  }
  const holdings: ClientHolding[] = [];
  for (const f of folioRows)
    for (const s of f.schemes ?? []) {
      const units = s?.units != null ? Number(s.units) : null;
      if (!s || !(units ?? Number(s.value ?? 0))) continue;
      holdings.push({
        key: `${f.folio_number}|${s.isin ?? s.schemeName}`,
        folioNo: f.folio_number,
        schemeName: s.schemeName ?? "Scheme",
        units,
        value: s.value != null ? Number(s.value) : null,
        nseSchemeCode: s.isin ? codeByIsin.get(s.isin) ?? null : null,
      });
    }
  holdings.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));

  return {
    open: !!nse && settings.enabled && settings.kinds.length > 0,
    settings,
    hasUcc: !!ucc,
    mayAct,
    firmName,
    orders: orders.map((o) => ({
      id: o.id,
      kind: o.kind,
      schemeName: o.scheme_name,
      amount: n(o.amount),
      units: n(o.units),
      allUnits: o.all_units,
      frequency: o.frequency,
      startDate: o.start_date,
      nextDueDate: o.next_due_date,
      instalmentsPaid: o.instalments_paid,
      allottedUnits: n(o.allotted_units),
      payoutAmount: n(o.payout_amount),
      payoutOn: o.payout_on,
      exchangeRef: o.exchange_ref,
      placedAt: o.placed_at,
      byClient: o.placed_via === "client_login",
      view: clientOrderView({ kind: o.kind, status: o.status, paymentStatus: o.payment_status, paymentLink: o.payment_link, exchangeRef: o.exchange_ref }),
    })),
    mandates,
    holdings,
    risk: { profile: inv?.risk_profile ?? null, provisional: !!inv?.risk_profile_provisional },
  };
}

/** Scheme search for the client: the firm's NSE list, regular plans only, with the fund's category. */
export async function searchClientSchemes(tx: Tx, tenantId: string, q: string, purpose: "purchase" | "sip") {
  const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`).replace(/\s+/g, "%")}%`;
  const allowed = purpose === "sip" ? sql`s.sip_allowed` : sql`s.purchase_allowed`;
  const rows = rowsOf<{ scheme_code: string; scheme_name: string; isin: string | null; min_purchase: Num; max_purchase: Num; category: string | null }>(
    await tx.execute(sql`
      SELECT DISTINCT ON (COALESCE(s.isin, s.scheme_name)) s.scheme_code, s.scheme_name, s.isin, s.min_purchase, s.max_purchase,
             (SELECT m.scheme_category FROM mf_schemes m WHERE m.isin = s.isin LIMIT 1) AS category
        FROM nse_schemes s
       WHERE s.tenant_id = ${tenantId}::uuid AND ${allowed} AND s.scheme_name ILIKE ${like}
       ORDER BY COALESCE(s.isin, s.scheme_name), s.min_purchase NULLS LAST, s.scheme_code
       LIMIT 60`)
  );
  return rows
    .filter((r) => !isDirectPlan(r.scheme_name))
    .slice(0, 25)
    .map((r) => ({ schemeCode: r.scheme_code, schemeName: r.scheme_name, category: r.category, minPurchase: r.min_purchase != null ? Number(r.min_purchase) : null }));
}

export type ClientOrderRequest =
  | { kind: "purchase"; schemeCode: string; amount: number; payMode: "NETBANKING" | "UPI" | "MANDATE"; vpa?: string | null; mandateId?: string | null }
  | { kind: "xsip"; schemeCode: string; amount: number; startDate: string; years: number; mandateId: string }
  | { kind: "redemption"; holdingKey: string; amount?: number | null; allUnits: boolean };

type Fail = { ok: false; error: string; status: number };

/**
 * Place an order for `investorId` on the client's own say-so. The caller has
 * checked the session may act for that member and that the client agreed to
 * the execution-only declaration (and, if shown, the risk warning).
 */
export async function placeClientOrder(
  tenantId: string,
  signedInId: string,
  investorId: string,
  req: ClientOrderRequest
): Promise<{ ok: true; order: OrderRow; link: string | null } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => {
    const firm = firstOf<{ name: string }>(await tx.execute(sql`SELECT COALESCE(display_name, legal_name, 'Your distributor') AS name FROM tenants WHERE id = ${tenantId}::uuid`));
    return loadClientNse(tx, tenantId, investorId, true, firm?.name ?? "Your distributor");
  });
  if (!pre.open) return { ok: false, error: "Your distributor does not take orders here.", status: 403 };
  if (!pre.hasUcc) return { ok: false, error: "Your account is not set up with NSE yet. Please contact your relationship manager.", status: 400 };

  let order: NewOrder;
  let holdingValue: number | null = null;
  if (req.kind === "redemption") {
    const h = pre.holdings.find((x) => x.key === req.holdingKey);
    if (!h) return { ok: false, error: "Pick a holding.", status: 400 };
    if (!h.nseSchemeCode) return { ok: false, error: "This fund cannot be withdrawn here. Please raise a request instead.", status: 400 };
    holdingValue = h.value;
    order = { kind: "redemption", schemeCode: h.nseSchemeCode, folioNo: h.folioNo, amount: req.allUnits ? null : req.amount ?? null, allUnits: req.allUnits };
  } else if (req.kind === "xsip") {
    const m = pre.mandates.find((x) => x.mandateId === req.mandateId);
    if (!m) return { ok: false, error: "Pick one of your approved bank mandates.", status: 400 };
    if (m.amount < req.amount) return { ok: false, error: "The SIP is more than this mandate's limit.", status: 400 };
    order = {
      kind: "xsip",
      schemeCode: req.schemeCode,
      amount: req.amount,
      frequency: "MONTHLY",
      startDate: req.startDate,
      installments: Math.round(req.years * 12),
      mandateId: req.mandateId,
      firstOrderToday: false,
    };
  } else {
    order = { kind: "purchase", schemeCode: req.schemeCode, buySellType: "FRESH", amount: req.amount };
  }
  const errors = checkClientOrder(pre.settings, { kind: req.kind, amount: req.amount ?? null, allUnits: req.kind === "redemption" && req.allUnits, holdingValue });
  if (errors.length) return { ok: false, error: errors.join(" "), status: 400 };
  if (req.kind !== "redemption") {
    const ok = await withTenant(tenantId, async (tx) =>
      firstOf<{ scheme_name: string }>(await tx.execute(sql`SELECT scheme_name FROM nse_schemes WHERE tenant_id = ${tenantId}::uuid AND scheme_code = ${req.schemeCode}`))
    );
    if (!ok || isDirectPlan(ok.scheme_name)) return { ok: false, error: "Pick a fund from the list.", status: 400 };
  }
  // An existing folio in the same fund makes it an additional purchase: NSE wants the folio.
  if (order.kind === "purchase") {
    const fo = await withTenant(tenantId, async (tx) =>
      firstOf<{ folio_number: string }>(
        await tx.execute(sql`
          SELECT f.folio_number FROM folios f, nse_schemes s, jsonb_array_elements(COALESCE(f.schemes, '[]'::jsonb)) e
           WHERE f.investor_id = ${investorId}::uuid AND f.closed_at IS NULL AND s.tenant_id = ${tenantId}::uuid
             AND s.scheme_code = ${order.schemeCode} AND s.isin IS NOT NULL AND e->>'isin' = s.isin
           LIMIT 1`)
      )
    );
    if (fo) order = { ...order, buySellType: "ADDITIONAL", folioNo: fo.folio_number };
  }

  const placed = await placeOrder(tenantId, { client: { signedInId } }, investorId, order);
  if (!placed.ok) return { ok: false, error: placed.error, status: placed.status ?? 502 };
  let row = placed.order;
  let link: string | null = row.authLink ?? null;

  if (row.kind === "purchase" && row.status === "placed" && row.exchangeRef && req.kind === "purchase") {
    const paid = await payForOrders(tenantId, null, [row.id], { mode: req.payMode, vpa: req.vpa ?? null, mandateId: req.mandateId ?? null });
    if (paid.ok) {
      row = paid.order;
      link = paid.order.paymentLink ?? link;
    }
  }
  await notifyRm(tenantId, investorId, row);
  return { ok: true, order: row, link };
}

/** Choose how to pay for one of the client's own unpaid purchases. */
export async function payClientOrder(
  tenantId: string,
  investorId: string,
  orderId: string,
  p: { payMode: "NETBANKING" | "UPI" | "MANDATE"; vpa?: string | null; mandateId?: string | null }
): Promise<{ ok: true; link: string | null } | Fail> {
  const mine = await withTenant(tenantId, async (tx) =>
    firstOf<{ id: string }>(await tx.execute(sql`SELECT id FROM nse_orders WHERE id = ${orderId}::uuid AND investor_id = ${investorId}::uuid AND kind = 'purchase'`))
  );
  if (!mine) return { ok: false, error: "Order not found.", status: 404 };
  const r = await payForOrders(tenantId, null, [orderId], { mode: p.payMode, vpa: p.vpa ?? null, mandateId: p.mandateId ?? null });
  if (!r.ok) return { ok: false, error: r.error, status: r.status ?? 502 };
  return { ok: true, link: r.order.paymentLink ?? null };
}

/** NSE's page where the client approves (and pays for) one of their own orders. */
export async function clientOrderLink(tenantId: string, investorId: string, orderId: string): Promise<{ ok: true; link: string } | Fail> {
  const mine = await withTenant(tenantId, async (tx) =>
    firstOf<{ id: string }>(await tx.execute(sql`SELECT id FROM nse_orders WHERE id = ${orderId}::uuid AND investor_id = ${investorId}::uuid`))
  );
  if (!mine) return { ok: false, error: "Order not found.", status: 404 };
  const r = await orderLink(tenantId, orderId);
  if (!r.ok) return { ok: false, error: r.error, status: r.status ?? 502 };
  return r;
}

async function notifyRm(tenantId: string, investorId: string, row: OrderRow) {
  await withTenant(tenantId, async (tx) => {
    const inv = firstOf<{ name: string; rm_id: string | null }>(await tx.execute(sql`SELECT name, rm_id FROM investors WHERE id = ${investorId}::uuid`));
    if (!inv?.rm_id) return;
    const what = CLIENT_NSE_KIND_LABEL[row.kind as ClientNseKind] ?? row.kind;
    const amt = row.amount ? ` ₹${Number(row.amount).toLocaleString("en-IN")}` : row.allUnits ? " all units" : "";
    await createNotification(tx, {
      tenantId,
      userId: inv.rm_id,
      kind: "nse.client_order",
      title: row.status === "placed" ? "A client placed an order on NSE" : "A client's NSE order did not go through",
      body: `${inv.name} · ${what}${amt} · ${row.schemeName ?? row.schemeCode}${row.status === "placed" ? "" : ` · ${row.error ?? row.exchangeRemark ?? row.status}`}`,
      linkUrl: `/dashboard/investors/${investorId}#nse`,
      severity: row.status === "placed" ? "info" : "warning",
    });
  });
}

