/**
 * NSE health check — one button in Settings → Integrations → NSE MF Invest
 * that tries every call the CRM makes and says, step by step, what answered.
 *
 * Several things in lib/nse/ were built from NSE's PDF without a live call
 * (the password encryption, the report status words, the order fields). This
 * proves them in minutes instead of on a client's first order.
 *
 * - In Live every step is a REPORT call: nothing is created on NSE.
 * - On UAT keys only it also proves the two things a firm buys this for:
 *   it REGISTERS a made-up test client (UCC, then FATCA) through the same
 *   mapping a real client takes, then places a small purchase for it and
 *   cancels it at once. A UAT test client code typed by the owner is used
 *   instead of registering one. None of this ever runs on Live keys.
 * - Nothing here writes to a client, an order or a mandate. The result is
 *   kept on the connection (encrypted with the keys) for the card to show.
 * - NSE is never called inside a database transaction.
 */
import { withTenant, type Tx } from "@/db/client";
import { getNseCredentials, getNseOrderSettings, noteNseState, type NseHealthStep, type NseHealthSummary } from "@/lib/kyc/credentials";
import { nsePost, type NseCredentials } from "@/lib/kyc/nse-client";
import { recordAudit } from "@/lib/audit";
import { healthOk, judgeReport, uatTestRegistration } from "./health-core";
import { fatcaPayload, uccPayload, validateUcc } from "./ucc";
import { sql } from "drizzle-orm";
import {
  NSE_PATHS,
  addDaysIso,
  dmyDash,
  indiaTodayIso,
  lifecyclePayload,
  newMemberRef,
  readRegAnswer,
  orderCancelPayload,
  orderPayload,
  planReportPayload,
  readCancelAnswer,
  readOrderAnswer,
} from "./payloads";

const SYS = { roles: ["system"] };

export type HealthOptions = {
  /** UAT only: a test client code NSE gave the firm, and a scheme to buy. */
  testClientCode?: string | null;
  testSchemeCode?: string | null;
  testAmount?: number | null;
  /** UAT only: a PAN to register the test client under (else a made-up one). */
  testPan?: string | null;
  /** UAT only: false skips registering a test client. */
  testRegister?: boolean;
};

async function step(key: string, label: string, fn: () => Promise<Pick<NseHealthStep, "status" | "detail">>): Promise<NseHealthStep> {
  try {
    return { key, label, ...(await fn()) };
  } catch (err) {
    return { key, label, status: "fail", detail: (err as Error)?.message || "Failed" };
  }
}

function appBase(): string {
  return (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || "").replace(/\/$/, "");
}

async function firmFacts(tx: Tx, tenantId: string) {
  const r = await tx.execute(sql`
    SELECT
      (SELECT count(*)::int FROM nse_schemes WHERE tenant_id = ${tenantId}::uuid) AS schemes,
      (SELECT exchange_ref FROM nse_orders
        WHERE tenant_id = ${tenantId}::uuid AND kind = 'purchase' AND exchange_ref IS NOT NULL
        ORDER BY created_at DESC LIMIT 1) AS last_purchase_ref,
      (SELECT count(*)::int FROM investors
        WHERE tenant_id = ${tenantId}::uuid AND nse_ucc_code IS NOT NULL AND deleted_at IS NULL) AS linked,
      (SELECT json_build_object('code', scheme_code, 'min', min_purchase) FROM nse_schemes
        WHERE tenant_id = ${tenantId}::uuid AND purchase_allowed
          AND COALESCE(min_purchase, 0) <= 5000
        ORDER BY min_purchase NULLS LAST, scheme_code LIMIT 1) AS test_scheme
  `);
  const row = (r.rows[0] ?? {}) as { schemes?: number; last_purchase_ref?: string | null; linked?: number; test_scheme?: { code: string; min: string | number | null } | null };
  return {
    schemes: Number(row.schemes ?? 0),
    lastPurchaseRef: row.last_purchase_ref ?? null,
    linked: Number(row.linked ?? 0),
    testScheme: row.test_scheme ? { code: String(row.test_scheme.code), min: Number(row.test_scheme.min ?? 0) || 0 } : null,
  };
}

export async function runNseHealthCheck(
  tenantId: string,
  userId: string,
  opts: HealthOptions = {},
): Promise<{ ok: true; result: NseHealthSummary; healthy: boolean } | { ok: false; error: string; status?: number }> {
  const pre = await withTenant(
    tenantId,
    async (tx) => ({
      creds: await getNseCredentials(tx, tenantId),
      orders: await getNseOrderSettings(tx, tenantId),
      facts: await firmFacts(tx, tenantId),
    }),
    SYS,
  );
  if (!pre.creds) return { ok: false, error: "Connect NSE MF Invest first, with the firm's keys.", status: 400 };
  const creds: NseCredentials = pre.creds;
  const today = indiaTodayIso();
  const weekAgo = addDaysIso(today, -6);
  const steps: NseHealthStep[] = [];

  // 1. The login — proves the keys, the password encryption and the IP.
  const login = await step("login", "Login (keys, encryption, whitelisted IP)", async () =>
    judgeReport(
      await nsePost(creds, NSE_PATHS.provOrders, {
        from_date: today, to_date: today, trans_type: "ALL", order_type: "ALL", sub_order_type: "ALL",
        client_code: "", order_status: "", settlement_type: "", order_ids: "", member_unique_ids: "", date_type: "REQUEST DATE",
      }),
    ),
  );
  steps.push(login);
  const loggedIn = login.status !== "fail";
  const needLogin = (key: string, label: string) => ({ key, label, status: "skip" as const, detail: "Skipped — the login failed." });

  // 2. Every report the status sync reads.
  const reports: Array<[string, string, string, unknown]> = [
    ["order_status", "Order status report", NSE_PATHS.orderStatus, {
      from_date: weekAgo, to_date: today, trans_type: "ALL", order_type: "ALL", sub_order_type: "ALL",
      client_code: "", order_status: "", settlement_type: "", order_ids: "", member_unique_ids: "", date_type: "REQUEST DATE",
    }],
    ["xsip_report", "SIP (XSIP) report", NSE_PATHS.xsipReport, {
      xsip_reg_id: "", client_code: "", from_date: dmyDash(weekAgo), to_date: dmyDash(today), member_unique_ids: "",
    }],
    ["stp_report", "STP report", NSE_PATHS.stpReport, planReportPayload("stp", [], [], weekAgo, today)],
    ["swp_report", "SWP report", NSE_PATHS.swpReport, planReportPayload("swp", [], [], weekAgo, today)],
    ["mandate_report", "Mandate status report", NSE_PATHS.mandateStatus, {
      mandate_id: "", client_code: "", from_date: weekAgo, to_date: today, memberMandateIds: "",
    }],
    ["client_master", "Client master (UCC) report", NSE_PATHS.clientMaster, {
      client_code: "", pan: "", PAN: "", from_date: dmyDash(weekAgo), to_date: dmyDash(today),
    }],
  ];
  for (const [key, label, path, body] of reports) {
    steps.push(loggedIn ? await step(key, label, async () => judgeReport(await nsePost(creds, path, body))) : needLogin(key, label));
  }

  // 3. Payment follow-up reads the order lifecycle — needs a purchase to ask about.
  if (!loggedIn) steps.push(needLogin("lifecycle", "Payment status (order lifecycle)"));
  else if (!pre.facts.lastPurchaseRef) steps.push({ key: "lifecycle", label: "Payment status (order lifecycle)", status: "skip", detail: "No purchase placed through NSE yet." });
  else steps.push(await step("lifecycle", "Payment status (order lifecycle)", async () =>
    judgeReport(await nsePost(creds, NSE_PATHS.orderLifecycle, lifecyclePayload([pre.facts.lastPurchaseRef!], today))),
  ));

  // 4. What the CRM itself needs.
  steps.push({
    key: "orders_on",
    label: "Orders switched on",
    status: pre.orders ? "pass" : "warn",
    detail: pre.orders ? "Orders through NSE are on." : "Orders are off — switch them on below to place orders.",
  });
  steps.push({
    key: "euin",
    label: "Default EUIN",
    status: pre.orders?.defaultEuin ? "pass" : "warn",
    detail: pre.orders?.defaultEuin ? `${pre.orders.defaultEuin} is sent when an RM has none.` : "None set — an order from an RM without an EUIN goes as execution-only.",
  });
  steps.push({
    key: "schemes",
    label: "Scheme list",
    status: pre.facts.schemes > 0 ? "pass" : "warn",
    detail: pre.facts.schemes > 0 ? `${pre.facts.schemes.toLocaleString("en-IN")} schemes loaded.` : "Not loaded yet — use Refresh schemes.",
  });
  steps.push({
    key: "clients",
    label: "Clients linked to NSE",
    status: pre.facts.linked > 0 ? "pass" : "warn",
    detail: pre.facts.linked > 0 ? `${pre.facts.linked.toLocaleString("en-IN")} client(s) have an NSE client code.` : "None yet — use Link existing client codes.",
  });
  const base = appBase();
  steps.push({
    key: "callback",
    label: "Payment callback address",
    status: base.startsWith("https://") ? "pass" : "warn",
    detail: base.startsWith("https://") ? `${base}/api/webhooks/nse-payment/…` : "The CRM has no public https address set (APP_URL); payments are still followed every 30 minutes.",
  });

  // 5. UAT only: register a test client, then a purchase placed and cancelled.
  const typedCode = (opts.testClientCode ?? "").trim().toUpperCase();
  const typedScheme = (opts.testSchemeCode ?? "").trim();
  if (creds.env !== "uat") {
    const live = "Never run in Live — it would create a real client or order. Run the check on UAT keys to try it.";
    steps.push({ key: "test_ucc", label: "Test client registration", status: "skip", detail: live });
    steps.push({ key: "test_order", label: "Test order", status: "skip", detail: live });
  } else if (!loggedIn) {
    steps.push(needLogin("test_ucc", "Test client registration"));
    steps.push(needLogin("test_order", "Test order"));
  } else {
    let code = typedCode;
    if (typedCode) {
      steps.push({ key: "test_ucc", label: "Test client registration", status: "skip", detail: `Using the test client code ${typedCode} you typed.` });
    } else if (opts.testRegister === false) {
      steps.push({ key: "test_ucc", label: "Test client registration", status: "skip", detail: "Switched off for this run." });
    } else {
      const form = uatTestRegistration({ pan: opts.testPan });
      let registered = false;
      steps.push(await step("test_ucc", "Test client registration (UCC)", async () => {
        const errs = validateUcc(form, today);
        if (errs.length) return { status: "fail", detail: `The CRM's own check refused the test client: ${errs.join(" ")}` };
        const r = await nsePost(creds, NSE_PATHS.uccRegister, uccPayload(form));
        if (!r.ok) return judgeReport(r);
        const a = readRegAnswer(r.body);
        if (!a) return { status: "warn", detail: "NSE answered, but not in the shape the CRM reads registrations in." };
        if (!a.success) return { status: "fail", detail: `NSE refused it: ${a.remark ?? a.status ?? "no reason given"}` };
        registered = true;
        return { status: "pass", detail: `Registered test client ${form.clientCode} (PAN ${form.primary.pan}).` };
      }));
      if (registered) {
        code = form.clientCode;
        steps.push(await step("test_fatca", "Test FATCA declaration", async () => {
          const r = await nsePost(creds, NSE_PATHS.fatca, fatcaPayload(form, "AINA CRM HEALTH CHECK"));
          if (!r.ok) return judgeReport(r);
          const a = readRegAnswer(r.body);
          if (!a) return { status: "warn", detail: "NSE answered, but not in the shape the CRM reads." };
          return a.success ? { status: "pass", detail: "Filed." } : { status: "fail", detail: `NSE refused it: ${a.remark ?? a.status ?? "no reason given"}` };
        }));
      }
    }

    const scheme = typedScheme || pre.facts.testScheme?.code || "";
    if (!code) {
      steps.push({ key: "test_order", label: "Test order", status: "skip", detail: "No test client — the registration did not go through, and no test client code was typed." });
    } else if (!scheme) {
      steps.push({ key: "test_order", label: "Test order", status: "skip", detail: "No scheme to buy — use Refresh schemes, or type a scheme code." });
    } else {
      let placedRef: string | null = null;
      const min = typedScheme ? 0 : pre.facts.testScheme?.min ?? 0;
      const amount = opts.testAmount && opts.testAmount > 0 ? opts.testAmount : Math.max(1000, Math.ceil(min));
      steps.push(await step("test_order", "Test order (UAT purchase)", async () => {
        const r = await nsePost(creds, NSE_PATHS.order, orderPayload({
          kind: "purchase",
          clientCode: code,
          schemeCode: scheme,
          buySellType: "FRESH",
          amount,
          dematPhysical: pre.orders?.dematPhysical ?? "P",
          euin: pre.orders?.defaultEuin ?? null,
          subBrokerArn: pre.orders?.subBrokerArn ?? null,
          subBrokerCode: pre.orders?.subBrokerCode ?? null,
          memberUniqueId: newMemberRef("P"),
          remarks: "CRM health check",
        }));
        if (!r.ok) return judgeReport(r);
        const a = readOrderAnswer(r.body);
        if (!a) return { status: "warn", detail: "NSE answered, but not in the shape the CRM reads orders in." };
        if (!a.success) return { status: "fail", detail: `NSE rejected ₹${amount.toLocaleString("en-IN")} in ${scheme} for ${code}: ${a.remark ?? a.status ?? "no reason given"}` };
        placedRef = a.ref;
        return { status: "pass", detail: `₹${amount.toLocaleString("en-IN")} in ${scheme} for ${code} accepted as order ${a.ref ?? "(no number)"}.` };
      }));
      if (placedRef) {
        const ref: string = placedRef;
        steps.push(await step("test_cancel", "Test order cancelled", async () => {
          const r = await nsePost(creds, NSE_PATHS.orderCancel, orderCancelPayload(code, ref, "CRM health check"));
          if (!r.ok) return judgeReport(r);
          const a = readCancelAnswer(r.body);
          if (!a) return { status: "warn", detail: `NSE answered, but not in the shape the CRM reads. Cancel order ${ref} on NSE.` };
          return a.success ? { status: "pass", detail: "Cancelled." } : { status: "fail", detail: `Not cancelled (${a.remark ?? a.status}). Cancel order ${ref} on NSE.` };
        }));
      }
    }
  }

  const result: NseHealthSummary = { at: new Date().toISOString(), env: creds.env, steps };
  const healthy = healthOk(steps);
  await withTenant(tenantId, async (tx) => {
    await noteNseState(tx, tenantId, {
      lastHealth: result,
      lastTestAt: result.at,
      lastTestOk: login.status !== "fail",
      ...(login.status === "fail" ? { lastError: login.detail, lastErrorAt: result.at } : {}),
    });
    await recordAudit(tx, {
      tenantId,
      actorUserId: userId,
      action: "integration.nse_health_check",
      entityType: "tenant",
      entityId: tenantId,
      after: { env: creds.env, steps: steps.map((s) => `${s.key}:${s.status}`) },
    });
  }, { userId });
  return { ok: true, result, healthy };
}
