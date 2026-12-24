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
import { nseMandates, nseOrders, nseSchemes, nseUccRegistrations, type NseOrderKind, type NseOrderStatus } from "@/db/schema/nse";
import { eventsOutbox } from "@/db/schema/outbox";
import { recordAudit } from "@/lib/audit";
import { getNseCredentials, getNseOrderSettings, noteNseState, type NseOrderSettings } from "@/lib/kyc/credentials";
import { nsePost, type NseCredentials, type NseHttpResult } from "@/lib/kyc/nse-client";
import { onNseOrderAccepted } from "./follow-through";
import { emitNseReminders, notePaymentChange } from "./reminders";
import { trackOrders } from "./tracking";
import { randomBytes } from "node:crypto";
import { draftFromClient, fatcaPayload, redactUccPayload, uccPayload, validateUcc, type ClientForUcc, type UccForm } from "./ucc";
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
  clientMandatesPayload,
  pickPurchaseScheme,
  mandateFromReport,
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
  LIFECYCLE_TYPES,
  paymentRefOf,
  xsipCancelPayload,
  xsipPayload,
  xsipStatusFromReport,
  isoFromNse,
  validateSwitch,
  switchPayload,
  readSwitchAnswer,
  validateStp,
  stpPayload,
  validateSwp,
  swpPayload,
  planCancelPayload,
  planReportPayload,
  planReportRef,
  lifecyclePayload,
  paymentStatusFrom,
  validatePayment,
  paymentPayload,
  readPaymentAnswer,
  validateBasket,
  type PaymentMode,
  type StepUpInput,
  type PlanFrequency,
  type MandateInput,
  type NseUccMatch,
  type XsipFrequency,
} from "./payloads";
import { readLifecycle } from "./journey";
import { earliestSipStart, parseSipMaster, sipRuleErrors } from "./sip-rules";

/** NSE's same-day purchase codes: …-L0 (liquid) and …-L1 (₹2 lakh and more). */
const LARGE_CODE = /-L[01]$/i;

const SYS = { roles: ["system"] };

export type Fail = { ok: false; error: string; status?: number };

export function callError(r: Extract<NseHttpResult, { ok: false }>): string {
  if (r.kind === "auth") return "NSE refused the firm's login. Check the keys and that NSE has whitelisted this server's IP for the API user (Settings → Integrations).";
  if (r.kind === "network") return "NSE did not answer. Try again in a minute.";
  return r.message;
}

export const notEnabled: Fail = { ok: false, error: "The firm has not switched on orders through NSE (Settings → Integrations → NSE MF Invest).", status: 400 };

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
export async function fetchUccRecord(creds: NseCredentials, clientCode: string): Promise<Record<string, unknown> | Fail> {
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
  await syncSipRules(tenantId, creds);
  return { ok: true, count: rows.length };
}

/** Each scheme's SIP dates, minimum and instalments (NSE's SIP master). A miss keeps the last good ones. */
async function syncSipRules(tenantId: string, creds: NseCredentials): Promise<number> {
  const r = await nsePost(creds, NSE_PATHS.masterDownload, { file_type: "SIP" }, 180_000);
  if (!r.ok || (r.body && typeof r.body === "object")) {
    console.warn(`[nse-schemes] tenant ${tenantId}: no SIP master`, r.ok ? "" : r.message);
    return 0;
  }
  let rules: ReturnType<typeof parseSipMaster>;
  try {
    rules = parseSipMaster(r.text);
  } catch (e) {
    console.warn(`[nse-schemes] tenant ${tenantId}:`, (e as Error).message);
    return 0;
  }
  const rows = [...rules].map(([code, list]) => ({ code, rules: list }));
  await withTenant(
    tenantId,
    async (tx) => {
      for (const batch of chunks(rows, 500)) {
        await tx.execute(sql`
          UPDATE nse_schemes s SET sip_rules = x.rules
            FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) AS x(code text, rules jsonb)
           WHERE s.tenant_id = ${tenantId}::uuid AND s.scheme_code = x.code AND s.sip_rules IS DISTINCT FROM x.rules`);
      }
    },
    SYS
  );
  return rows.length;
}

// ─── orders ─────────────────────────────────────────────────────────────────

type Plan = {
  frequency: PlanFrequency;
  startDate: string;
  installments: number;
  amount?: number | null;
  units?: number | null;
  firstOrderToday: boolean;
  folioNo?: string | null;
  euin?: string | null;
};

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
      stepUp?: StepUpInput | null;
    }
  | {
      kind: "switch";
      schemeCode: string;
      toSchemeCode: string;
      buySellType: "FRESH" | "ADDITIONAL";
      amount?: number | null;
      units?: number | null;
      allUnits?: boolean;
      folioNo?: string | null;
      euin?: string | null;
    }
  | ({ kind: "stp"; schemeCode: string; toSchemeCode: string; buySellType: "FRESH" | "ADDITIONAL" } & Plan)
  | ({ kind: "swp"; schemeCode: string } & Plan);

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

const REF_KIND: Record<NseOrderKind, "P" | "R" | "X" | "S" | "T" | "W"> = { purchase: "P", redemption: "R", xsip: "X", switch: "S", stp: "T", swp: "W" };

/** The account NSE pays a client's withdrawals into: the UCC's default bank, read on the server. */
async function payoutAccount(tenantId: string, clientId: string): Promise<string | Fail> {
  const pre = await withTenant(tenantId, async (tx) => {
    const creds = await getNseOrderSettings(tx, tenantId);
    const [c] = await tx.select({ code: investors.nseUccCode }).from(investors).where(and(eq(investors.id, clientId), eq(investors.tenantId, tenantId))).limit(1);
    return { creds, code: c?.code ?? null };
  });
  if (!pre.creds) return notEnabled;
  if (!pre.code) return { ok: false, error: "Link the client's NSE UCC first.", status: 400 };
  const rec = await fetchUccRecord(pre.creds, pre.code);
  if ("ok" in rec && rec.ok === false) return rec as Fail;
  const r = rec as Record<string, unknown>;
  const idx = [1, 2, 3, 4, 5].find((i) => /^Y/i.test(String(r[`default_bank_flag_${i}`] ?? "").trim()) && String(r[`account_no_${i}`] ?? "").trim())
    ?? [1, 2, 3, 4, 5].find((i) => String(r[`account_no_${i}`] ?? "").trim());
  return idx ? String(r[`account_no_${idx}`]).trim() : { ok: false, error: "The client has no bank account on NSE.", status: 400 };
}

/**
 * Place an order (purchase, redemption, switch) or register an XSIP, STP or
 * SWP for one client. The caller has checked the user's rights on the client.
 */
/** Who placed an order: a staff user, or the client from their own login (execution-only). */
export type PlacedBy = { userId: string } | { client: { signedInId: string } };

export async function placeOrder(
  tenantId: string,
  userId: string | PlacedBy,
  clientId: string,
  o: NewOrder
): Promise<{ ok: true; order: OrderRow } | Fail> {
  const by: PlacedBy = typeof userId === "string" ? { userId } : userId;
  const staffId = "userId" in by ? by.userId : null;
  const viaClient = "client" in by ? by.client : null;
  const today = indiaTodayIso();
  let swpAccount = "";
  if (o.kind === "swp") {
    const acct = await payoutAccount(tenantId, clientId);
    if (typeof acct !== "string") return acct;
    swpAccount = acct;
  }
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
    const findScheme = async (code: string) =>
      (await tx.select().from(nseSchemes).where(and(eq(nseSchemes.tenantId, tenantId), eq(nseSchemes.schemeCode, code))).limit(1))[0] ?? null;
    let scheme = await findScheme(o.schemeCode);
    const missing = { ok: false as const, error: "That scheme is not in NSE's scheme list for the firm. Refresh the list in Settings → Integrations.", status: 400 };
    if (!scheme) return missing;
    // -L0 / -L1 are NSE's codes for same-day purchases only; everything else uses the fund's plain code.
    const plain = async (row: typeof nseSchemes.$inferSelect | null) => (row && LARGE_CODE.test(row.schemeCode) ? (await findScheme(row.schemeCode.replace(LARGE_CODE, ""))) ?? row : row);
    if (o.kind !== "purchase") scheme = (await plain(scheme))!;
    const toScheme = o.kind === "switch" || o.kind === "stp" ? await plain(await findScheme(o.toSchemeCode)) : null;
    if ((o.kind === "switch" || o.kind === "stp") && !toScheme) return missing;
    if (o.kind === "purchase" && !scheme.purchaseAllowed) return { ok: false as const, error: "NSE does not allow purchases in this scheme.", status: 400 };
    if (o.kind === "purchase" && o.amount > 0) {
      // The same fund under its other NSE codes (same ISIN, else same name): the amount picks the code.
      const siblings = await tx
        .select()
        .from(nseSchemes)
        .where(and(eq(nseSchemes.tenantId, tenantId), scheme.isin ? eq(nseSchemes.isin, scheme.isin) : eq(nseSchemes.schemeName, scheme.schemeName)))
        .limit(20);
      const band = pickPurchaseScheme(scheme, siblings, o.amount, o.buySellType === "ADDITIONAL");
      if (!band.ok) return { ok: false as const, error: band.error, status: 400 };
      scheme = band.scheme;
    }
    if ((o.kind === "redemption" || o.kind === "swp") && !scheme.redemptionAllowed) return { ok: false as const, error: "NSE does not allow redemptions in this scheme.", status: 400 };
    if (o.kind === "xsip" && !scheme.sipAllowed) return { ok: false as const, error: "NSE does not allow SIPs in this scheme.", status: 400 };
    if ((o.kind === "switch" || o.kind === "stp") && toScheme && scheme.amcCode && toScheme.amcCode && scheme.amcCode !== toScheme.amcCode)
      return { ok: false as const, error: "Money can move only within the same fund house.", status: 400 };
    if ((o.kind === "switch" || o.kind === "stp") && toScheme && !toScheme.purchaseAllowed) return { ok: false as const, error: "NSE does not allow money into the target scheme.", status: 400 };
    let mandateLimit: number | null = null;
    if (o.kind === "xsip") {
      const ruleErrors = sipRuleErrors(scheme.sipRules, { frequency: o.frequency, startDate: o.startDate, amount: o.amount, installments: o.installments, physical: settings.dematPhysical === "P" });
      if (ruleErrors.length) return { ok: false as const, error: ruleErrors.join(" "), status: 400 };
      const [m] = await tx
        .select({ status: nseMandates.status, amount: nseMandates.amount, type: nseMandates.mandateType })
        .from(nseMandates)
        .where(and(eq(nseMandates.tenantId, tenantId), eq(nseMandates.mandateId, o.mandateId), eq(nseMandates.clientCode, client.nseUccCode)))
        .limit(1);
      // A mandate registered outside the CRM is NSE's to judge; one we know must be approved.
      // NSE takes a SIP on a mandate still with the bank when it starts late enough: 5 days for an e-mandate, 20 for paper.
      if (m && m.status !== "approved") {
        if (m.status !== "pending") return { ok: false as const, error: "That mandate is not usable. Pick another or register a new one.", status: 400 };
        const from = earliestSipStart(today, { status: m.status, type: m.type }, false);
        if (o.firstOrderToday || o.startDate < from)
          return { ok: false as const, error: `That mandate is still with the bank, so this SIP can start from ${dmyDash(from)} at the earliest, with no instalment today.`, status: 400 };
      }
      mandateLimit = m?.amount != null ? Number(m.amount) : null;
    }

    // A client's own order carries no EUIN: AMFI's execution-only declaration.
    const euin = viaClient ? null : await euinFor(tx, tenantId, client, o.euin, settings);
    const ref = newMemberRef(REF_KIND[o.kind]);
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
    switch (o.kind) {
      case "xsip": {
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
          stepUp: o.stepUp ?? null,
          mandateLimit,
        };
        errors = validateXsip(x, today);
        payload = errors.length ? null : xsipPayload(x);
        path = NSE_PATHS.xsip;
        break;
      }
      case "switch": {
        const x = {
          ...common,
          fromSchemeCode: scheme.schemeCode,
          toSchemeCode: toScheme!.schemeCode,
          buySellType: o.buySellType,
          amount: o.amount ?? null,
          units: o.units ?? null,
          allUnits: !!o.allUnits,
          folioNo: o.folioNo ?? null,
        };
        errors = validateSwitch(x);
        payload = errors.length ? null : switchPayload(x);
        path = NSE_PATHS.switch;
        break;
      }
      case "stp": {
        const x = {
          ...common,
          fromSchemeCode: scheme.schemeCode,
          toSchemeCode: toScheme!.schemeCode,
          buySellType: o.buySellType,
          frequency: o.frequency,
          startDate: o.startDate,
          installments: o.installments,
          amount: o.amount ?? null,
          units: o.units ?? null,
          firstOrderToday: o.firstOrderToday,
          folioNo: o.folioNo ?? null,
        };
        errors = validateStp(x, today);
        payload = errors.length ? null : stpPayload(x);
        path = NSE_PATHS.stp;
        break;
      }
      case "swp": {
        const x = {
          ...common,
          schemeCode: scheme.schemeCode,
          accountNo: swpAccount,
          frequency: o.frequency,
          startDate: o.startDate,
          installments: o.installments,
          amount: o.amount ?? null,
          units: o.units ?? null,
          firstOrderToday: o.firstOrderToday,
          folioNo: o.folioNo ?? null,
        };
        errors = validateSwp(x, today);
        payload = errors.length ? null : swpPayload(x);
        path = NSE_PATHS.swp;
        break;
      }
      default: {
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
    }
    if (errors.length) return { ok: false as const, error: errors.join(" "), status: 400 };

    const byUnits = "units" in o && !!o.units && !("allUnits" in o && o.allUnits);
    const allUnits = "allUnits" in o ? !!o.allUnits : false;
    const plan = o.kind === "xsip" || o.kind === "stp" || o.kind === "swp";
    const amountText = allUnits || byUnits ? null : o.amount != null && o.amount > 0 ? String(o.amount) : null;
    const unitsText = byUnits && "units" in o ? String(o.units) : null;
    // The same order twice in a few minutes is a double click or a resend after
    // a dropped connection, and NSE would execute both. One at a time per client.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`nse-order:${client.id}`}))`);
    const twin = await tx.execute(sql`
      SELECT 1 FROM nse_orders
       WHERE tenant_id = ${tenantId}::uuid AND investor_id = ${client.id}::uuid AND kind = ${o.kind}
         AND scheme_code = ${scheme.schemeCode} AND to_scheme_code IS NOT DISTINCT FROM ${toScheme?.schemeCode ?? null}::text
         AND amount IS NOT DISTINCT FROM ${amountText}::numeric AND units IS NOT DISTINCT FROM ${unitsText}::numeric
         AND all_units = ${allUnits} AND folio_no IS NOT DISTINCT FROM ${o.folioNo || null}::text
         AND status IN ('submitting', 'unknown', 'placed', 'accepted') AND created_at > now() - interval '3 minutes'
       LIMIT 1`);
    if (twin.rows.length) return { ok: false as const, error: "The same order was sent less than 3 minutes ago. Check it in the order list; to place it once more, wait and try again.", status: 409 };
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
        toSchemeCode: toScheme?.schemeCode ?? null,
        toSchemeName: toScheme?.schemeName ?? null,
        buySellType: "buySellType" in o ? o.buySellType : null,
        amount: amountText,
        units: unitsText,
        allUnits,
        folioNo: o.folioNo || null,
        dematPhysical: settings.dematPhysical,
        frequency: plan ? o.frequency : null,
        startDate: plan ? o.startDate : null,
        installments: plan ? o.installments : null,
        mandateId: o.kind === "xsip" ? o.mandateId : null,
        firstOrderToday: plan ? o.firstOrderToday : false,
        sipChanges: o.kind === "xsip" && o.stepUp ? { stepUp: { ...o.stepUp, endDate: o.stepUp.endDate ?? null } } : null,
        euin,
        memberUniqueId: ref,
        status: "submitting",
        request: payload as object,
        placedBy: staffId,
        placedVia: viaClient ? "client_login" : null,
        placedByClient: viaClient?.signedInId ?? null,
        executionOnly: !!viaClient,
      })
      .returning();
    return { ok: true as const, row, settings, payload, path };
  });
  if (!pre.ok) return pre;

  const call = await nsePost(pre.settings, pre.path, pre.payload);
  const kind = pre.row.kind;
  const sw = call.ok && kind === "switch" ? readSwitchAnswer(call.body) : null;
  const answer = !call.ok ? null : kind === "switch" ? sw : kind === "xsip" || kind === "stp" || kind === "swp" ? readRegAnswer(call.body) : readOrderAnswer(call.body);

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
      actorUserId: staffId,
      actorType: staffId ? "user" : "system",
      action: `nse.${row.kind}.${status === "placed" ? "placed" : status}`,
      entityType: "investor",
      entityId: row.investorId,
      after: { orderId: row.id, scheme: row.schemeCode, toScheme: row.toSchemeCode, amount: row.amount, units: row.units, allUnits: row.allUnits, exchangeRef: row.exchangeRef, switchInRef: sw?.inRef ?? null, status, error },
    });
    if (status === "placed" && row.investorId) {
      await tx.insert(eventsOutbox).values({
        tenantId,
        kind: "nse.order_placed",
        entityType: "investor",
        entityId: row.investorId,
        after: { orderId: row.id, kind: row.kind, schemeCode: row.schemeCode, schemeName: row.schemeName, toSchemeName: row.toSchemeName, amount: row.amount, exchangeRef: row.exchangeRef },
        meta: { actorUserId: staffId, placedVia: viaClient ? "client_login" : null },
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

/** NSE's links for a product: one per holder, and NSE's own reason when it gives none. */
export type AuthLinks = { links: Array<{ holder: string; link: string }>; error: string | null };

export async function fetchAuthLinks(creds: NseCredentials, kind: NseOrderKind | "mandate" | "ucc", ref: string): Promise<AuthLinks> {
  const r = await nsePost(creds, NSE_PATHS.getLink, { productType: linkProductType(kind), productRefId: ref });
  if (!r.ok) return { links: [], error: callError(r) };
  if (!r.body || typeof r.body !== "object") return { links: [], error: null };
  const b = r.body as Record<string, unknown>;
  const links = (
    [
      ["First holder", b.firstHolderLink],
      ["Second holder", b.secondHolderLink],
      ["Third holder", b.thirdHolderLink],
    ] as const
  )
    .map(([holder, v]) => ({ holder, link: String(v ?? "").trim() }))
    .filter((x) => /^https?:\/\//i.test(x.link));
  const said = String(b.errorMessage ?? b.error_remark ?? b.message ?? "").trim();
  const error = links.length
    ? null
    : /already.{0,20}open/i.test(said)
      ? "The client already has NSE's page open. They should close it and use the link again."
      : said || null;
  return { links, error };
}

async function fetchAuthLink(creds: NseCredentials, kind: NseOrderKind | "mandate" | "ucc", ref: string): Promise<string | null> {
  return (await fetchAuthLinks(creds, kind, ref)).links[0]?.link ?? null;
}

async function loadOrder(tx: Tx, tenantId: string, orderId: string) {
  const [row] = await tx.select().from(nseOrders).where(and(eq(nseOrders.id, orderId), eq(nseOrders.tenantId, tenantId))).limit(1);
  return row ?? null;
}

/** The client's authorisation / payment link for an order, fetched again. */
export async function orderLink(tenantId: string, orderId: string): Promise<{ ok: true; link: string; others: AuthLinks["links"] } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => ({ creds: await getNseOrderSettings(tx, tenantId), order: await loadOrder(tx, tenantId, orderId) }));
  if (!pre.creds) return notEnabled;
  if (!pre.order?.exchangeRef) return { ok: false, error: "NSE has not given this order a number yet.", status: 400 };
  // With the payment set, NSE's payment link carries the method and bank; hand that one out.
  if (pre.order.paymentLink && (pre.order.paymentStatus === "requested" || pre.order.paymentStatus === "pending")) return { ok: true, link: pre.order.paymentLink, others: [] };
  const got = await fetchAuthLinks(pre.creds, pre.order.kind, pre.order.exchangeRef);
  const link = got.links[0]?.link;
  if (!link) return { ok: false, error: got.error || "NSE has no link for this order (it may already be authorised)." };
  await withTenant(tenantId, (tx) => tx.update(nseOrders).set({ authLink: link, updatedAt: new Date() }).where(eq(nseOrders.id, orderId)));
  return { ok: true, link, others: got.links.slice(1) };
}

/** Ask NSE to send its authorisation email / SMS to the client again. */
export async function resendAuthorisation(tenantId: string, kind: NseOrderKind | "mandate" | "ucc", ref: string): Promise<{ ok: true } | Fail> {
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
  if (o.kind === "purchase" && o.paymentStatus === "paid") return { ok: false, error: "The client has paid for this order, so NSE will not cancel it.", status: 400 };

  // A switch is cancelled like an order, by its switch-out number.
  const [payload, path] =
    o.kind === "xsip"
      ? [xsipCancelPayload(o.clientCode, o.exchangeRef, reason.code ?? "13", reason.text ?? ""), NSE_PATHS.xsipCancel]
      : o.kind === "stp" || o.kind === "swp"
        ? [planCancelPayload(o.kind, o.clientCode, o.exchangeRef, reason.text ?? ""), o.kind === "stp" ? NSE_PATHS.stpCancel : NSE_PATHS.swpCancel]
        : [orderCancelPayload(o.clientCode, o.exchangeRef, reason.text || "Cancelled from Aina CRM"), NSE_PATHS.orderCancel];
  const call = await nsePost(pre.creds, path, payload);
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
        sql`(${nseOrders.status} IN ('submitting', 'unknown', 'placed') OR (${nseOrders.kind} = 'purchase' AND ${nseOrders.status} = 'accepted' AND ${nseOrders.paymentStatus} IN ('requested', 'pending'))
          OR (${nseOrders.kind} IN ('purchase', 'redemption') AND ${nseOrders.status} = 'accepted' AND ${nseOrders.createdAt} > now() - interval '12 days'
              AND ${nseOrders.allottedUnits} IS NULL AND ${nseOrders.payoutOn} IS NULL))`,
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
  const trades = pre.open.filter((o) => o.kind === "purchase" || o.kind === "redemption" || o.kind === "switch");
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

  // STP / SWP: their registration reports, by number, else by our reference.
  for (const kind of ["stp", "swp"] as const) {
    const plans = pre.open.filter((o) => o.kind === kind);
    for (const batch of chunks(plans, 50)) {
      const withRef = batch.filter((o) => o.exchangeRef);
      const body = withRef.length === batch.length
        ? planReportPayload(kind, withRef.map((o) => o.exchangeRef!), [], today, today)
        : planReportPayload(kind, [], batch.map((o) => o.memberUniqueId), addDaysIso(today, -30), today);
      const r = await nsePost(creds, kind === "stp" ? NSE_PATHS.stpReport : NSE_PATHS.swpReport, body);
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
        const row = rep.rows.find((x) => (o.exchangeRef && planReportRef(kind, x) === o.exchangeRef) || String(x.member_unique_id ?? "").trim() === o.memberUniqueId);
        if (!row) continue;
        const ref = planReportRef(kind, row) || o.exchangeRef;
        const exStatus = String(row.status ?? "").trim() || null;
        const next = xsipStatusFromReport(exStatus) ?? "placed";
        if (next !== o.status || ref !== o.exchangeRef || exStatus !== o.exchangeStatus) {
          changes.push({ order: o, patch: { status: next, exchangeRef: ref, exchangeStatus: exStatus, placedAt: o.placedAt ?? new Date() } });
        }
      }
    }
  }

  // Who has authorised, and the payment: NSE's order lifecycle report, one kind at a time.
  const numbered = pre.open.filter((o) => o.exchangeRef);
  const groups = Object.keys(LIFECYCLE_TYPES).flatMap((kind) => chunks(numbered.filter((o) => o.kind === kind), 50).map((batch) => ({ kind, batch })));
  const readAt = new Date().toISOString();
  for (const { kind, batch } of groups) {
    const r = await nsePost(creds, NSE_PATHS.orderLifecycle, lifecyclePayload(batch.map((o) => o.exchangeRef!), today, kind));
    if (!r.ok) {
      lastError = callError(r);
      if (r.kind === "auth") break;
      continue;
    }
    const rep = readReport(r.body);
    if (!rep.ok) continue;
    for (const o of batch) {
      const row = rep.rows.find((x) => String(x.product_id ?? "").trim() === o.exchangeRef);
      if (!row) continue;
      changes.push({ order: o, patch: { lifecycle: readLifecycle(row, readAt) } });
      const pay = kind === "purchase" && o.paymentStatus !== "paid" && o.paymentStatus !== "failed" ? paymentStatusFrom(row.payment_status) : null;
      if (pay && pay !== o.paymentStatus) {
        changes.push({
          order: o,
          patch: {
            paymentStatus: pay,
            paymentMode: String(row.mode_of_payment ?? "").trim() || o.paymentMode,
            paymentRef: paymentRefOf(row) || o.paymentRef,
            paidAt: pay === "paid" ? o.paidAt ?? new Date() : o.paidAt,
          },
        });
      }
    }
  }

  const now = new Date();
  await withTenant(tenantId, async (tx) => {
    for (const o of pre.open) {
      const mine = changes.filter((x) => x.order.id === o.id);
      const c = mine.length ? { order: o, patch: Object.assign({}, ...mine.map((x) => x.patch)) as Partial<OrderRow> } : null;
      const [updated] = await tx
        .update(nseOrders)
        .set({ ...(c?.patch ?? {}), lastSyncedAt: now, updatedAt: now })
        .where(eq(nseOrders.id, o.id))
        .returning();
      if (updated && c?.patch.status === "accepted" && o.status !== "accepted") await onNseOrderAccepted(tx, tenantId, updated);
      if (c?.patch.paymentStatus && c.patch.paymentStatus !== o.paymentStatus) {
        await notePaymentChange(tx, tenantId, o, o.paymentStatus, c.patch.paymentStatus, c.patch.paymentMode ?? o.paymentMode);
      }
      if (c?.patch.status === "invalid" && o.status !== "invalid" && o.investorId) {
        await tx.insert(eventsOutbox).values({
          tenantId,
          kind: "nse.order_rejected",
          entityType: "investor",
          entityId: o.investorId,
          before: { status: o.status },
          after: { orderId: o.id, kind: o.kind, schemeName: o.schemeName, amount: o.amount == null ? null : Number(o.amount), exchangeRef: o.exchangeRef, reason: c.patch.exchangeRemark ?? c.patch.exchangeStatus ?? null },
          meta: { trigger: onlyInvestor ? "manual" : "sync" },
        });
      }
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
  return { ok: true, checked: pre.open.length, changed: new Set(changes.filter((c) => c.patch.status && c.patch.status !== c.order.status).map((c) => c.order.id)).size };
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
        kind: next === "approved" ? "nse.mandate_approved" : next === "rejected" ? "nse.mandate_rejected" : "nse.mandate_status_changed",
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

/**
 * Every mandate NSE holds for this client's UCC — registered in the CRM or
 * not — onto the client's NSE card, so an existing mandate can carry a SIP.
 * Known ones are refreshed, new ones added; nothing is ever deleted. The
 * client record's mandate fields are filled only when it has no active one.
 */
export async function importClientMandates(
  tenantId: string,
  userId: string | null,
  investorId: string
): Promise<{ ok: true; found: number; added: number; updated: number } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => {
    const settings = await getNseOrderSettings(tx, tenantId);
    const [c] = await tx
      .select({ code: investors.nseUccCode, mandateStatus: investors.mandateStatus })
      .from(investors)
      .where(and(eq(investors.id, investorId), eq(investors.tenantId, tenantId)))
      .limit(1);
    return { settings, client: c ?? null };
  }, SYS);
  if (!pre.settings) return notEnabled;
  const code = pre.client?.code;
  if (!code) return { ok: false, error: "The client has no NSE UCC.", status: 400 };

  const r = await nsePost(pre.settings, NSE_PATHS.mandateStatus, clientMandatesPayload(code));
  if (!r.ok) return { ok: false, error: callError(r), status: 502 };
  const rep = readReport(r.body);
  if (!rep.ok) return { ok: false, error: `NSE: ${rep.error}`, status: 502 };
  const rows = rep.rows.map((row) => mandateFromReport(row, code)).filter((m): m is NonNullable<typeof m> => !!m);
  if (!rows.length) return { ok: true, found: 0, added: 0, updated: 0 };

  const now = new Date();
  let added = 0;
  let updated = 0;
  await withTenant(tenantId, async (tx) => {
    for (const m of rows) {
      // A mandate the CRM registered is matched by NSE's mandate id too, in case NSE drops our member id.
      const [known] = await tx
        .select({ id: nseMandates.id })
        .from(nseMandates)
        .where(and(eq(nseMandates.tenantId, tenantId), sql`(${nseMandates.mandateId} = ${m.mandateId} OR ${nseMandates.memberMandateNo} = ${m.memberMandateNo})`))
        .limit(1);
      const facts = {
        mandateId: m.mandateId,
        amount: m.amount,
        bankName: m.bankName,
        startDate: m.startDate,
        endDate: m.endDate,
        status: m.status,
        exchangeStatus: m.exchangeStatus,
        umrn: m.umrn,
        remark: m.remark,
        lastSyncedAt: now,
        updatedAt: now,
      };
      if (known) {
        await tx.update(nseMandates).set({ ...facts, investorId: sql`COALESCE(${nseMandates.investorId}, ${investorId}::uuid)` }).where(eq(nseMandates.id, known.id));
        updated++;
      } else {
        await tx.insert(nseMandates).values({
          tenantId,
          investorId,
          clientCode: code,
          memberMandateNo: m.memberMandateNo,
          mandateType: m.mandateType,
          accountMasked: m.accountMasked,
          createdBy: userId,
          ...facts,
        });
        added++;
      }
    }
    const best = rows.filter((m) => m.status === "approved").sort((a, b) => Number(b.amount) - Number(a.amount))[0];
    if (best && pre.client?.mandateStatus !== "active") {
      await tx
        .update(investors)
        .set({ mandateStatus: "active", mandateRefNo: best.umrn ?? best.mandateId, mandateAmount: best.amount })
        .where(and(eq(investors.id, investorId), eq(investors.tenantId, tenantId)));
    }
    if (added) {
      await recordAudit(tx, {
        tenantId,
        actorUserId: userId ?? undefined,
        actorType: userId ? undefined : "system",
        action: "nse.mandates_imported",
        entityType: "investor",
        entityId: investorId,
        after: { clientCode: code, added, mandateIds: rows.map((m) => m.mandateId) },
      });
    }
  }, SYS);
  return { ok: true, found: rows.length, added, updated };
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
      await emitNseReminders(tenantId);
      const { refreshWaitingClients } = await import("./readiness");
      await refreshWaitingClients(tenantId).catch((err) => console.error(`[nse-clients] tenant ${tenantId} failed:`, (err as Error)?.message));
      // Instalments, allotments and pay-outs (each order at most every 3 hours).
      await trackOrders(tenantId).catch((err) => console.error(`[nse-track] tenant ${tenantId} failed:`, (err as Error)?.message));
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

// ─── payment through NSE ────────────────────────────────────────────────────

export type NewPayment = {
  mode: PaymentMode;
  /** Which of the client's banks on NSE (1–5) — UPI, net banking, cheque. Read on the server. */
  bankIndex?: number | null;
  vpa?: string | null;
  utr?: string | null;
  chequeNo?: string | null;
  chequeDate?: string | null;
  mandateId?: string | null;
};

function appBase(): string {
  return (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || "").replace(/\/$/, "");
}

/**
 * Collect the money for a purchase through NSE's payment service. UPI sends
 * a collect request to the client's UPI app; net banking returns a link the
 * client opens; a mandate debits it; NEFT/RTGS and cheque record what the
 * client already did. The bank account is read from NSE, never typed.
 */
export async function payForOrder(
  tenantId: string,
  userId: string,
  orderId: string,
  p: NewPayment & { alsoOrderIds?: string[] | null }
): Promise<{ ok: true; order: OrderRow; orders: OrderRow[] } | Fail> {
  const ids = [orderId, ...(p.alsoOrderIds ?? []).filter((x) => x && x !== orderId)];
  return payForOrders(tenantId, userId, [...new Set(ids)], p);
}

/**
 * The cart: one payment for several purchases of the same client. NSE takes
 * up to 50 order ids, answers with one basket and one link, and the orders
 * share the payment token so its callback re-checks all of them.
 */
export async function payForOrders(
  tenantId: string,
  /** The staff user, or null when the client pays from their own login. */
  userId: string | null,
  orderIds: string[],
  p: NewPayment
): Promise<{ ok: true; order: OrderRow; orders: OrderRow[] } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => {
    const creds = await getNseOrderSettings(tx, tenantId);
    const rows = orderIds.length ? await tx.select().from(nseOrders).where(and(eq(nseOrders.tenantId, tenantId), inArray(nseOrders.id, orderIds))) : [];
    const first = rows[0];
    let mandateLimit: number | null = null;
    if (p.mode === "MANDATE" && p.mandateId && first) {
      const [m] = await tx
        .select({ amount: nseMandates.amount })
        .from(nseMandates)
        .where(and(eq(nseMandates.tenantId, tenantId), eq(nseMandates.mandateId, p.mandateId), eq(nseMandates.clientCode, first.clientCode)))
        .limit(1);
      mandateLimit = m?.amount != null ? Number(m.amount) : null;
    }
    return { creds, rows, mandateLimit };
  });
  if (!pre.creds) return notEnabled;
  const orders = orderIds.map((id) => pre.rows.find((r) => r.id === id)).filter((r): r is OrderRow => !!r);
  if (orders.length !== orderIds.length) return { ok: false, error: "Order not found", status: 404 };
  if (orders.some((o) => o.investorId !== orders[0].investorId)) return { ok: false, error: "Orders paid together must be for the same client.", status: 400 };
  if (orders.some((o) => o.kind !== "purchase")) return { ok: false, error: "Only a purchase is paid for here; a SIP is paid by its mandate.", status: 400 };
  if (orders.some((o) => !o.exchangeRef)) return { ok: false, error: "NSE has not given an order a number yet.", status: 400 };
  if (orders.some((o) => o.status === "rejected" || o.status === "cancelled" || o.status === "invalid")) return { ok: false, error: "An order is no longer live.", status: 400 };
  if (orders.some((o) => o.paymentStatus === "paid")) return { ok: false, error: "An order is already paid.", status: 400 };
  const basketErrors = validateBasket(
    orders.map((o) => ({ clientCode: o.clientCode, kind: o.kind, exchangeRef: o.exchangeRef, amount: o.amount != null ? Number(o.amount) : null })),
    p.mode,
    pre.mandateLimit
  );
  if (basketErrors.length) return { ok: false, error: basketErrors.join(" "), status: 400 };
  const clientCode = orders[0].clientCode;

  let accountNo: string | null = null;
  let ifsc: string | null = null;
  if (p.mode === "UPI" || p.mode === "NETBANKING" || p.mode === "CHEQUE") {
    const rec = await fetchUccRecord(pre.creds, clientCode);
    if ("ok" in rec && rec.ok === false) return rec as Fail;
    const r = rec as Record<string, unknown>;
    const idx = p.bankIndex ?? [1, 2, 3, 4, 5].find((i) => /^Y/i.test(String(r[`default_bank_flag_${i}`] ?? "").trim())) ?? 1;
    accountNo = String(r[`account_no_${idx}`] ?? "").trim() || null;
    ifsc = String(r[`ifsc_code_${idx}`] ?? "").trim().toUpperCase() || null;
    if (!accountNo) return { ok: false, error: "That bank is not on the client's NSE record.", status: 400 };
  }

  const token = randomBytes(18).toString("base64url");
  const base = appBase();
  const input = {
    mode: p.mode,
    clientCode,
    orderIds: orders.map((o) => o.exchangeRef as string),
    mandateId: p.mandateId ?? null,
    accountNo,
    ifsc,
    vpa: p.vpa ?? null,
    utr: p.utr ?? null,
    chequeNo: p.chequeNo ?? null,
    chequeDate: p.chequeDate ?? null,
    callbackUrl: base ? `${base}/api/webhooks/nse-payment/${token}` : null,
  };
  const errors = validatePayment(input, indiaTodayIso());
  if (errors.length) return { ok: false, error: errors.join(" "), status: 400 };

  const call = await nsePost(pre.creds, NSE_PATHS.payment, paymentPayload(input));
  const ans = call.ok ? readPaymentAnswer(call.body) : null;
  const failed = !call.ok || !ans || !ans.success;
  const remark = !call.ok ? callError(call) : !ans ? "NSE's answer could not be read." : ans.remark;
  // A transfer or cheque already made is recorded; NSE confirms it in the order lifecycle.
  const status = failed ? "failed" : p.mode === "UPI" || p.mode === "NETBANKING" ? "requested" : "pending";
  const typedRef = p.mode === "NEFT" || p.mode === "RTGS" ? (p.utr ?? "").trim() : p.mode === "CHEQUE" ? (p.chequeNo ?? "").trim() : null;

  const saved = await withTenant(tenantId, async (tx) => {
    const out: OrderRow[] = [];
    for (const o of orders) {
      const [row] = await tx
        .update(nseOrders)
        .set({
          paymentMode: p.mode,
          paymentStatus: status,
          paymentRef: ans?.ref ?? typedRef,
          paymentLink: ans?.link ?? null,
          paymentRemark: remark,
          paymentRequestedAt: new Date(),
          paymentToken: failed ? null : token,
          basketRef: orders.length > 1 && !failed ? ans?.basket ?? null : o.basketRef,
          updatedAt: new Date(),
        })
        .where(and(eq(nseOrders.id, o.id), eq(nseOrders.tenantId, tenantId)))
        .returning();
      await recordAudit(tx, {
        tenantId,
        actorUserId: userId,
        actorType: userId ? "user" : "system",
        action: failed ? "nse.payment.failed" : "nse.payment.requested",
        entityType: "investor",
        entityId: row.investorId,
        after: { orderId: row.id, exchangeRef: row.exchangeRef, mode: p.mode, status, remark, together: orders.length > 1 ? orders.map((x) => x.exchangeRef) : undefined },
      });
      out.push(row);
    }
    return out;
  });
  if (failed) return { ok: false, error: remark || "NSE did not take the payment." };
  return { ok: true, order: saved[0], orders: saved };
}

export async function checkPayment(tenantId: string, orderId: string): Promise<{ ok: true; order: OrderRow } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => ({ creds: await getNseOrderSettings(tx, tenantId), order: await loadOrder(tx, tenantId, orderId) }), SYS);
  if (!pre.creds) return notEnabled;
  const o = pre.order;
  if (!o) return { ok: false, error: "Order not found", status: 404 };
  let next: "paid" | "failed" | "pending" | null = null;
  let mode = o.paymentMode;
  let ref = o.paymentRef;
  if (o.paymentMode === "UPI" && o.paymentRef) {
    const r = await nsePost(pre.creds, NSE_PATHS.upiStatus, { nse_upi_ref_no: o.paymentRef, client_code: o.clientCode });
    if (!r.ok) return { ok: false, error: callError(r) };
    const b = (r.body ?? {}) as Record<string, unknown>;
    next = paymentStatusFrom(b.status ?? b.upi_status ?? b.payment_status);
  } else if (o.exchangeRef) {
    const r = await nsePost(pre.creds, NSE_PATHS.orderLifecycle, lifecyclePayload([o.exchangeRef], indiaTodayIso()));
    if (!r.ok) return { ok: false, error: callError(r) };
    const rep = readReport(r.body);
    if (!rep.ok) return { ok: false, error: rep.error };
    const row = rep.rows.find((x) => String(x.product_id ?? "").trim() === o.exchangeRef);
    if (row) {
      next = paymentStatusFrom(row.payment_status);
      mode = String(row.mode_of_payment ?? "").trim() || mode;
      ref = paymentRefOf(row) || ref;
    }
  }
  if (!next || (next === o.paymentStatus && mode === o.paymentMode && ref === o.paymentRef)) return { ok: true, order: o };
  const nextStatus = next;
  const order = await withTenant(tenantId, async (tx) => {
    const [row] = await tx
      .update(nseOrders)
      .set({ paymentStatus: nextStatus, paymentMode: mode, paymentRef: ref, paidAt: nextStatus === "paid" ? o.paidAt ?? new Date() : o.paidAt, updatedAt: new Date() })
      .where(eq(nseOrders.id, o.id))
      .returning();
    await notePaymentChange(tx, tenantId, o, o.paymentStatus, nextStatus, mode);
    return row;
  }, SYS);
  return { ok: true, order };
}

/** NSE's payment callback names our token; the body is never trusted — we ask NSE. */
export async function onPaymentCallback(token: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return false;
  // A cart's orders share one token: re-check every one of them.
  const hits = await withSystem((tx) => tx.select({ id: nseOrders.id, tenantId: nseOrders.tenantId }).from(nseOrders).where(eq(nseOrders.paymentToken, token)).limit(50));
  if (!hits.length) return false;
  for (const h of hits) await checkPayment(h.tenantId, h.id);
  return true;
}

// ─── registering a client on NSE (CLIENTCOMMON183 + FATCA) ─────────────────

export type UccRegRow = typeof nseUccRegistrations.$inferSelect;

/** A first draft of the NSE record from the client master. */
export async function uccDraft(tenantId: string, clientId: string): Promise<{ ok: true; form: UccForm; last: UccRegRow | null } | Fail> {
  return withTenant(tenantId, async (tx) => {
    const settings = await getNseOrderSettings(tx, tenantId);
    if (!settings) return notEnabled;
    const [c] = await tx.select().from(investors).where(and(eq(investors.id, clientId), eq(investors.tenantId, tenantId))).limit(1);
    if (!c) return { ok: false as const, error: "Client not found", status: 404 };
    const td = (c.typeDetails ?? {}) as { nominationOptOut?: boolean; guardian?: ClientForUcc["guardian"]; nri?: ClientForUcc["nri"] };
    const banks = (c.bankAccounts ?? []) as { ifsc?: string; isPrimary?: boolean }[];
    const bank = banks.find((b) => b.isPrimary) ?? banks[0];
    const input: ClientForUcc = {
      name: c.name,
      pan: c.pan ?? "",
      dob: c.dob ?? null,
      gender: c.gender ?? null,
      email: c.email ?? null,
      phone: c.phone ?? null,
      investorCategory: c.investorCategory ?? null,
      taxStatus: c.taxStatus ?? null,
      occupation: c.occupation ?? null,
      incomeRange: c.incomeRange ?? null,
      modeOfHolding: c.modeOfHolding ?? null,
      birthPlace: c.birthPlace ?? null,
      ckycNumber: c.ckycNumber ?? null,
      mobileRelation: c.mobileRelation ?? null,
      emailRelation: c.emailRelation ?? null,
      address: (c.address ?? null) as ClientForUcc["address"],
      nominees: (c.nominees ?? null) as ClientForUcc["nominees"],
      nominationOptOut: !!td.nominationOptOut,
      guardian: td.guardian ?? null,
      nri: td.nri ?? null,
      secondHolderFirstName: c.secondHolderFirstName ?? null,
      secondHolderLastName: c.secondHolderLastName ?? null,
      bankIfsc: bank?.ifsc ?? null,
      firmDematPhysical: settings.dematPhysical,
    };
    const [last] = await tx
      .select()
      .from(nseUccRegistrations)
      .where(and(eq(nseUccRegistrations.tenantId, tenantId), eq(nseUccRegistrations.investorId, clientId)))
      .orderBy(desc(nseUccRegistrations.createdAt))
      .limit(1);
    return { ok: true as const, form: draftFromClient(input), last: last ?? null };
  });
}

/**
 * Send the client's record to NSE. On success the code is linked to the
 * client, FATCA is filed for an individual / minor / NRI, and NSE's
 * activation link (the client confirms their details) is fetched. The full
 * bank account is sent once and stored masked.
 */
export async function registerUcc(
  tenantId: string,
  userId: string,
  clientId: string,
  form: UccForm
): Promise<{ ok: true; reg: UccRegRow } | Fail> {
  const errors = validateUcc(form, indiaTodayIso());
  if (errors.length) return { ok: false, error: errors.join(" "), status: 400 };
  const body = uccPayload(form);
  const code = body.reg_details[0].client_code;
  const pre = await withTenant(tenantId, async (tx) => {
    const settings = await getNseOrderSettings(tx, tenantId);
    if (!settings) return notEnabled;
    const [c] = await tx
      .select({ id: investors.id, nseUccCode: investors.nseUccCode })
      .from(investors)
      .where(and(eq(investors.id, clientId), eq(investors.tenantId, tenantId)))
      .limit(1);
    if (!c) return { ok: false as const, error: "Client not found", status: 404 };
    if (c.nseUccCode) return { ok: false as const, error: `The client is already linked to NSE code ${c.nseUccCode}.`, status: 409 };
    const [taken] = await tx
      .select({ id: investors.id })
      .from(investors)
      .where(and(eq(investors.tenantId, tenantId), eq(investors.nseUccCode, code)))
      .limit(1);
    if (taken) return { ok: false as const, error: `Another client already uses NSE code ${code}.`, status: 409 };
    const [row] = await tx
      .insert(nseUccRegistrations)
      .values({ tenantId, investorId: clientId, clientCode: code, status: "submitting", request: redactUccPayload(body), createdBy: userId })
      .returning();
    return { ok: true as const, settings, row };
  });
  if (!pre.ok) return pre;

  const call = await nsePost(pre.settings, NSE_PATHS.uccRegister, body);
  const ans = call.ok ? readRegAnswer(call.body) : null;
  const status: UccRegRow["status"] = !call.ok ? (call.kind === "auth" || (call.kind === "http" && (call.status ?? 500) < 500) ? "failed" : "unknown") : !ans ? "unknown" : ans.success ? "registered" : "failed";
  const remark = !call.ok ? callError(call) : ans?.remark ?? (ans ? null : "NSE's answer could not be read; check the code on NSE before trying again.");

  // FATCA, then NSE's activation link — only once the client exists on NSE.
  let fatcaStatus: UccRegRow["fatcaStatus"] = "not_sent";
  let fatcaRemark: string | null = null;
  let fatcaResponse: unknown = null;
  let authLink: string | null = null;
  if (status === "registered") {
    if (form.fatca.file) {
      const user = await withTenant(tenantId, async (tx) => {
        const r = await tx.execute(sql`SELECT name FROM users WHERE id = ${userId}::uuid`);
        return String((r.rows[0] as { name?: string } | undefined)?.name ?? "Aina CRM");
      });
      const f = await nsePost(pre.settings, NSE_PATHS.fatca, fatcaPayload(form, user));
      const fa = f.ok ? readRegAnswer(f.body) : null;
      fatcaResponse = f.ok ? f.body : { error: f.message };
      fatcaStatus = fa?.success ? "filed" : "failed";
      fatcaRemark = !f.ok ? callError(f) : fa?.remark ?? (fa ? null : "NSE's FATCA answer could not be read.");
    }
    authLink = await fetchAuthLink(pre.settings, "ucc", code);
  }

  const reg = await withTenant(tenantId, async (tx) => {
    const [row] = await tx
      .update(nseUccRegistrations)
      .set({
        status,
        remark,
        response: call.ok ? (call.body as object) : { error: call.message, kind: call.kind, status: call.status ?? null },
        fatcaStatus,
        fatcaRemark,
        fatcaResponse: fatcaResponse as object | null,
        authLink,
        updatedAt: new Date(),
      })
      .where(eq(nseUccRegistrations.id, pre.row.id))
      .returning();
    if (status === "registered") {
      await tx.update(investors).set({ nseUccCode: code, updatedAt: new Date() }).where(and(eq(investors.id, clientId), eq(investors.tenantId, tenantId)));
    }
    await recordAudit(tx, {
      tenantId,
      actorUserId: userId,
      action: `nse.ucc.${status}`,
      entityType: "investor",
      entityId: clientId,
      after: { clientCode: code, status, remark, fatcaStatus, fatcaRemark },
    });
    return row;
  });
  return { ok: true, reg };
}
