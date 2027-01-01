/**
 * Worker process entry point. Run via `npm run worker`.
 *
 * Starts every background worker in a single Node process. In production
 * with higher load, split into multiple processes by passing
 * `WORKER_GROUPS=outbox,wf,seg` etc.
 */

import v8 from "node:v8";
import "dotenv/config";
import { startOutboxPollerWorker } from "./outbox-poller";
import { startWorkflowRunnerWorker } from "./workflow-runner";
import { startSegmentMaterializerWorker } from "./segment-materializer";
import { startMasterSchedulerWorker } from "./master-scheduler";
import { startWorkflowRulesSchedulerWorker } from "./workflow-rules-scheduler";
import { startWorkflowRulesTimeScannerWorker } from "./workflow-rules-time-scanner";
import { startBlueprintSLAWorker } from "./blueprint-sla-worker";
import { startScheduledCommsWorker } from "./scheduled-comms";
import { startReportSchedulerWorker } from "./report-scheduler";
import { startTaskReminderScannerWorker } from "./task-reminder-scanner";
import { startPhoneAlertsWorker } from "./phone-alerts";
import { startVartifyTemplateSyncWorker } from "./vartify-template-sync";
import { startCampaignDispatcherWorker } from "./campaign-dispatcher";
import { startImapPollerWorker } from "./imap-poller";
import { startRtaInboxPollerWorker } from "./rta-inbox-poller";
import { startZohoSyncWorker } from "./zoho-sync";
import { startZohoAttachmentsWorker } from "./zoho-attachments";
import { startZohoPullWorker } from "./zoho-pull";
import { startZohoLoadWorker } from "./zoho-load";
import { startRtaImportWorker, enqueueRerunsForAllFirms, enqueueRescansForAllFirms, enqueueSipReapplyForAllFirms } from "./rta-import-worker";
import { startDailyBriefingWorker } from "./daily-briefing";
import { startDailyTaskReportWorker } from "./daily-task-report";
import { startWeeklyDigestWorker } from "./weekly-digest";
import { startDailyBusinessMessageWorker } from "./daily-business-message";
import { runDailyOpsScan } from "./daily-ops-scanner";
import { runKycRefresh } from "@/lib/kyc/refresh";
import { runNseSchemeSync, runNseStatusSync } from "@/lib/nse/service";
import { runMonthlyComplianceSweep } from "./monthly-compliance-seeder";
import { runReconciliationScan } from "./reconciliation-scanner";
import { runAumRefresh } from "./aum-refresh";
import { runHoldingsReconciliation } from "./reconciliation-holdings";
import { runMarketScan } from "./market-scanner";
import { runFeedIngest } from "./feed-ingest";
import { runStatementScheduler } from "./statement-scheduler";
import { refreshNav } from "@/lib/finance/nav-feed";
import { refreshMonthEndNavs } from "@/lib/finance/nav-month-ends";
import { refreshNfos } from "@/lib/mf/nfo-feed";
import { syncMfSchemeCatalog, enrichMfSchemes } from "@/lib/finance/mfapi";
import { describeRun, getLastRun, recordRun } from "./scheduler-state";
import { recordDailySnapshots } from "./firm-snapshot-recorder";
import { runDscReminder } from "./dsc-reminder";
import { runBillingDaily, runBillingEmailRetries } from "@/lib/billing/jobs";
import { captureError } from "@/lib/observability/capture";

const groups = (process.env.WORKER_GROUPS ?? "outbox,wf,seg,sched,wa_sync,mail,ops,monthly,nav,recon,market,feed,statements,zoho,rta,briefing")
  .split(",")
  .map((s) => s.trim());
// 'sched' covers the scheduled-comms drain too (kept with the other schedulers).

const stops: Array<() => void> = [];

/**
 * Schedule a once-a-day fixed-time job with MISSED-RUN CATCH-UP + run recording.
 *
 * On boot, if today's scheduled time already passed and the job's last recorded
 * run predates it (process was down at that moment), it runs immediately instead
 * of silently skipping the day. Every run records a watermark + heartbeat in
 * `scheduler_state` so a readiness probe can tell automation is alive.
 */
function scheduleDaily(
  group: string,
  jobName: string,
  hour: number,
  minute: number,
  fn: () => Promise<unknown>,
  bootEnv?: string
) {
  if (!groups.includes(group)) return;

  const run = async (reason: string) => {
    try {
      // Read the job's OWN report rather than assuming a returned promise means
      // success — see describeRun: a swallowed per-tenant failure was being
      // recorded as "ok" every night.
      const result = await fn();
      const { status, detail } = describeRun(result, reason);
      await recordRun(jobName, status, detail);
    } catch (err) {
      captureError(`[${jobName}] ${reason} run failed`, err);
      await recordRun(jobName, "error", (err as Error)?.message);
    }
  };

  // Missed-run catch-up.
  void (async () => {
    const now = new Date();
    const scheduledToday = new Date(now);
    scheduledToday.setHours(hour, minute, 0, 0);
    if (now >= scheduledToday) {
      const last = await getLastRun(jobName);
      if (!last || last < scheduledToday) {
        console.log(`[${jobName}] missed today's ${hour}:${String(minute).padStart(2, "0")} run — catching up now`);
        await run("catchup");
      }
    }
    if (bootEnv && process.env[bootEnv] === "1") await run("boot");
  })();

  const scheduleNext = () => {
    const now = new Date();
    const next = new Date(now);
    next.setHours(hour, minute, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    const delayMs = next.getTime() - now.getTime();
    const t = setTimeout(async () => {
      await run("scheduled");
      scheduleNext();
    }, delayMs);
    t.unref?.();
    stops.push(() => clearTimeout(t));
    console.log(`[${jobName}] next run at ${next.toISOString()} (in ${Math.round(delayMs / 60000)} min)`);
  };
  scheduleNext();
}

if (groups.includes("outbox")) stops.push(startOutboxPollerWorker());
if (groups.includes("wf")) stops.push(startWorkflowRunnerWorker());
if (groups.includes("seg")) stops.push(startSegmentMaterializerWorker());
if (groups.includes("sched")) {
  stops.push(startMasterSchedulerWorker());
  stops.push(startWorkflowRulesSchedulerWorker());
  stops.push(startWorkflowRulesTimeScannerWorker());
  stops.push(startBlueprintSLAWorker());
  stops.push(startScheduledCommsWorker());
  stops.push(startCampaignDispatcherWorker());
  stops.push(startReportSchedulerWorker());
  // Task due-date/reminder sweep — fires overdue alerts (previously never
  // triggered) + per-task reminders every 5 min.
  stops.push(startTaskReminderScannerWorker());
  stops.push(startPhoneAlertsWorker());
}
if (groups.includes("wa_sync")) stops.push(startVartifyTemplateSyncWorker());
if (groups.includes("mail")) {
  stops.push(startImapPollerWorker());
  // Direct RTA mailback auto-import: polls the catch-all inbox MFDs forward to.
  stops.push(startRtaInboxPollerWorker());
}
if (groups.includes("zoho")) stops.push(startZohoSyncWorker());
if (groups.includes("zoho")) stops.push(startZohoAttachmentsWorker());
if (groups.includes("zoho")) stops.push(startZohoPullWorker());
if (groups.includes("zoho")) stops.push(startZohoLoadWorker());
/**
 * RTA files that imported only partly — rows waiting on a folio master, or a
 * worker that died mid-file — are re-run every night (and after each master
 * import) by rta-import-worker's runRerunJob. 21:45 UTC = 03:15 IST, before the
 * morning mail arrives.
 */
scheduleDaily("rta", "rta-rerun", 21, 45, enqueueRerunsForAllFirms);

if (groups.includes("rta")) {
  stops.push(startRtaImportWorker());
  // Once after the ZIP opener was fixed (password kept as typed, its other forms
  // tried, ZipCrypto read by CRC — 2026-11-17): retry every firm's already-refused
  // ZIPs with the passwords it has saved, instead of waiting for someone to save one.
  void (async () => {
    const job = "rta-rescan-rejected-opener-2026-11-17";
    if (await getLastRun(job)) return;
    try {
      const r = await enqueueRescansForAllFirms();
      console.log(`[rta-rescan] queued a rescan of refused ZIPs for ${r.firms} firm(s)`);
      await recordRun(job, "ok", `${r.firms} firm(s)`);
    } catch (err) {
      captureError("[rta-rescan] one-off rescan failed to queue", err);
    }
  })();
  // Once after password-protected Excel files became readable (2026-11-18): a CAMS .xls
  // that is an encrypted workbook was filed as "layout not recognised"; retry those.
  void (async () => {
    const job = "rta-rescan-encrypted-excel-2026-11-18";
    if (await getLastRun(job)) return;
    try {
      const r = await enqueueRescansForAllFirms();
      console.log(`[rta-rescan] queued a rescan of unreadable Excel files for ${r.firms} firm(s)`);
      await recordRun(job, "ok", `${r.firms} firm(s)`);
    } catch (err) {
      captureError("[rta-rescan] one-off rescan failed to queue", err);
    }
  })();
  // Once per fix to how a SIP register is applied: re-apply each firm's kept registers, with no re-upload.
  // 24 Nov 2026: the registrar's own status counts. 26 Dec 2026: a rejected twin no longer stops the live SIP,
  // two SIPs of one day stay two, and a daily SIP counts as daily (planRegister, lib/rta/sip-match.ts).
  void (async () => {
    const job = "rta-reapply-sip-register-2026-12-26";
    if (await getLastRun(job)) return;
    try {
      const r = await enqueueSipReapplyForAllFirms();
      console.log(`[rta-reapply] queued a SIP register re-apply for ${r.firms} firm(s)`);
      await recordRun(job, "ok", `${r.firms} firm(s)`);
    } catch (err) {
      captureError("[rta-reapply] one-off SIP re-apply failed to queue", err);
    }
  })();
  // FP mailback import shares the "rta" worker group (same import surface).
}
// Morning briefing — 8 AM IST digest (in-app + email) per RM/owner. The worker
// computes the IST window itself (server clock is UTC) and dedupes per day, so
// a plain interval registration is correct here (not scheduleDaily/local-time).
if (groups.includes("briefing")) {
  stops.push(startDailyBriefingWorker());
  // Yesterday's task report by email, for the firms with the switch on.
  stops.push(startDailyTaskReportWorker());
  // The day's MF business to Microsoft Teams, for the firms that set it up.
  stops.push(startDailyBusinessMessageWorker());
  // Monday "your firm this week" digest for owners/branch heads (9 AM IST).
  stops.push(startWeeklyDigestWorker());
}

/**
 * Daily ops scanner — fires once a day at 06:30 local time. Scans every
 * tenant for birthdays / anniversaries / minor-to-major / dormancy /
 * KYC + risk-profile expiry and emits events the recipes consume.
 *
 * Why not in master-scheduler: the scanner is a single sweep, not a
 * per-trigger fire. Wiring it through workflow_triggers would create
 * one trigger per tenant. A self-scheduled tick is cheaper and easier
 * to reason about.
 */
scheduleDaily("ops", "daily-ops-scanner", 6, 30, runDailyOpsScan, "DAILY_OPS_ON_BOOT");

/**
 * KYC status from the KRA, by PAN, through each firm's own NSE MF Invest
 * connection (lib/kyc/refresh.ts). 02:30 UTC = 08:00 IST, inside NSE's working
 * day. Only firms that saved their keys and left the daily refresh on; one call
 * at a time, oldest check first, capped per firm.
 */
scheduleDaily("ops", "kyc-status-refresh", 2, 30, runKycRefresh, "KYC_REFRESH_ON_BOOT");

/**
 * NSE MF Invest orders (lib/nse/), for every firm that switched them on:
 *  - NSE's scheme master, daily at 01:30 UTC = 07:00 IST;
 *  - open orders, XSIPs and mandates read back from NSE's reports every
 *    30 minutes from 08:30 to 21:30 IST (03:00–16:00 UTC), when NSE works.
 */
scheduleDaily("ops", "nse-scheme-sync", 1, 30, runNseSchemeSync, "NSE_SCHEMES_ON_BOOT");
if (groups.includes("ops")) {
  let running = false;
  const tick = async () => {
    const h = new Date().getUTCHours();
    if (running || h < 3 || h > 16) return;
    running = true;
    try {
      const r = await runNseStatusSync();
      if (r.orders || r.changed) console.log(`[nse-sync] ${r.tenants} firm(s), ${r.orders} open order(s), ${r.changed} changed`);
    } catch (err) {
      console.error("[nse-sync] failed:", (err as Error)?.message);
    } finally {
      running = false;
    }
  };
  const interval = setInterval(tick, 30 * 60 * 1000);
  interval.unref?.();
  stops.push(() => clearInterval(interval));
}

/**
 * Daily firm snapshot — records each tenant's AUM / clients / SIP book at 00:05
 * local, powering the copilot's AUM/SIP trend. Scheduled early so the missed-run
 * catch-up in scheduleDaily seeds the very first data point immediately on the
 * deploy that ships this (00:05 has already passed on any normal-hours deploy).
 */
scheduleDaily("ops", "daily-firm-snapshot", 0, 5, recordDailySnapshots, "FIRM_SNAPSHOT_ON_BOOT");

/**
 * DDQ 4.26 — annual Declaration of Self-Certification. Checked daily at 07:00
 * (cheap: it no-ops the moment the FY's DSC is recorded) so the reminder lands
 * as soon as the new financial year opens and stays until the DSC is filed.
 */
scheduleDaily("ops", "dsc-reminder", 7, 0, runDscReminder, "DSC_REMINDER_ON_BOOT");

/**
 * AUM-priced billing (lib/billing/jobs.ts). Daily at 03:20: the renewal review
 * re-prices every renewal falling within the next 7 days from the firm's AUM in
 * the CRM — once per firm per renewal date, so a re-run or a catch-up changes
 * nothing. Hourly: retry welcome emails that did not go. Tax-invoice, quote
 * follow-up and "need a hand importing your clients?" emails are off
 * (2026-12-24) — see lib/billing/jobs.ts.
 */
scheduleDaily("ops", "billing-renewal-review", 3, 20, () => runBillingDaily(), "BILLING_REVIEW_ON_BOOT");
if (groups.includes("ops")) {
  const tick = async () => {
    try {
      await runBillingEmailRetries();
    } catch (err) {
      console.error("[billing-email-retry] tick failed:", (err as Error).message);
    }
  };
  const interval = setInterval(tick, 60 * 60 * 1000);
  interval.unref?.();
  stops.push(() => clearInterval(interval));
}

// The client review-due reminder (a "Portfolio review due — <client>" task and
// bell alert for every client whose review date came round) was turned off for
// every firm on 2026-11-17 at the owner's request; migration 0263 cancelled the
// open tasks it had raised. The review date itself still shows on the client,
// the dashboards and the Families "Review due" filter.

/**
 * Monthly compliance checklist — seeds the standard SEBI-flavoured tasks
 * to every active tenant on the 1st of each month at 06:00. Hourly tick
 * is cheap; we no-op unless it's actually the 1st and we haven't run
 * already in this calendar month.
 */
if (groups.includes("monthly")) {
  let lastRunYearMonth = ""; // YYYY-MM of last run
  const tick = async () => {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    // Only fire on the 1st of the month and at most once per calendar month.
    if (now.getDate() === 1 && ym !== lastRunYearMonth) {
      try {
        await runMonthlyComplianceSweep();
        lastRunYearMonth = ym;
      } catch (err) {
        console.error("[monthly-compliance] sweep failed:", err);
      }
    }
  };
  // Once on boot if requested.
  if (process.env.MONTHLY_COMPLIANCE_ON_BOOT === "1") {
    void runMonthlyComplianceSweep();
  }
  const interval = setInterval(tick, 60 * 60 * 1000); // hourly
  interval.unref?.();
  stops.push(() => clearInterval(interval));
  console.log("[monthly-compliance] hourly check armed — fires on 1st of each month");
}

/**
 * Download the AMFI feed, then save every client's AUM at those prices — one
 * chain, so the AUM can never be saved before the NAVs it needs, including on
 * the catch-up run after a restart (src/workers/aum-refresh.ts).
 *
 * `onlyIfChanged` is for the extra runs through the day: AMFI publishes from the
 * evening of the NAV date through the next morning, one fund house after
 * another, so a single 06:00 download leaves late publishers on the day before
 * until the next 06:00 — a day behind, every day. A run that finds no new NAV
 * stops after the download; one that does re-saves the AUM.
 *
 * Runs are queued one behind another: several catch-ups can fire together after
 * a restart, and two downloads upserting scheme_nav at once would only fight.
 */
let navChain: Promise<unknown> = Promise.resolve();
function refreshNavAndAum(tag: string, onlyIfChanged: boolean) {
  const job = async () => {
    let navError: unknown = null;
    let changed = 1;
    try {
      const r = await refreshNav();
      changed = r.changed;
      console.log(`[${tag}] upserted ${r.written} schemes, ${r.changed} with a new NAV (nav date ~${r.navDate})`);
    } catch (err) {
      // A failed download leaves the NAVs we have, but new registrar data still
      // needs its AUM saved. Record the failure after the refresh has run.
      navError = err;
      captureError(`[${tag}] AMFI download failed`, err);
    }
    let aum: unknown = { navChanged: changed };
    if (!onlyIfChanged || (changed > 0 && !navError)) aum = await runAumRefresh();
    if (navError) throw navError;
    return aum;
  };
  const run = navChain.then(job, job);
  navChain = run.catch(() => undefined);
  return run;
}

/**
 * Daily NAV refresh — 06:00 local, always followed by the AUM save. This is
 * what keeps live portfolio valuation + XIRR current. Self-scheduled tick, same
 * rationale as the daily-ops scanner (single sweep, not per-tenant).
 *
 * It must run BEFORE the 06:30 daily-ops scanner (which reads the saved AUM). At
 * 07:00 it ran after it, so the stored AUM the dashboards read was a day behind
 * the client page's live figure (15 Oct 2026: Ahpal Rs 720.45 Cr stored vs
 * Rs 726.47 Cr on the pages).
 *
 * The AUM save follows the download in this same chain (aum-refresh.ts): it used
 * to sit inside the scan transaction, where any other section failing rolled
 * every firm back.
 */
scheduleDaily("nav", "nav-refresh", 6, 0, () => refreshNavAndAum("nav-refresh", false), "NAV_REFRESH_ON_BOOT");

/**
 * NFOs open on AMFI — 06:40, after the NAV refresh — so the proposal's scheme
 * picker can offer them (lib/mf/nfo-feed.ts). Same worker group as the NAVs.
 */
scheduleDaily("nav", "nfo-refresh", 6, 40, () => refreshNfos(), "NFO_REFRESH_ON_BOOT");

/**
 * Extra NAV passes through AMFI's publishing window (22:00 and 23:30 the night
 * of the NAV date; 09:00 and 12:00 for the slow publishers). Each re-saves the
 * AUM only when the download brought a new NAV, so a quiet pass costs one
 * download. Job names are separate so each has its own missed-run catch-up.
 */
for (const [name, hour, minute] of [
  ["nav-refresh-2200", 22, 0],
  ["nav-refresh-2330", 23, 30],
  ["nav-refresh-0900", 9, 0],
  ["nav-refresh-1200", 12, 0],
] as const) {
  scheduleDaily("nav", name, hour, minute, () => refreshNavAndAum(name, true));
}

/**
 * Month-end NAVs for the client login's 12-month chart — 09:30. Queued behind
 * the NAV passes, so the two never write NAVs at once. Usually nothing to do:
 * one download at the start of a month (lib/finance/nav-month-ends.ts).
 */
scheduleDaily("nav", "nav-month-ends", 9, 30, () => {
  const run = navChain.then(() => refreshMonthEndNavs());
  navChain = run.catch(() => undefined);
  return run;
});

/**
 * Daily MF scheme catalog sync — pulls the full scheme list from mfapi.in at
 * 05:30 (before the AMFI NAV refresh) and progressively enriches scheme detail
 * (fund house / type / category / latest NAV). Platform-shared (mf_schemes),
 * so every MFD tenant gets the same up-to-date scheme + AMC + NAV catalog,
 * which powers the scheme/AMC autocomplete. Lives in the "nav" group.
 */
scheduleDaily(
  "nav",
  "mfapi-catalog",
  5,
  30,
  async () => {
    const c = await syncMfSchemeCatalog();
    const e = await enrichMfSchemes(1500);
    console.log(`[mfapi-catalog] upserted ${c.written}/${c.fetched} schemes; enriched ${e.updated}/${e.scanned}`);
  },
  "MFAPI_SYNC_ON_BOOT"
);

/**
 * Reconciliation scanner — fires once a day at 07:30 local (after the 06:00
 * NAV refresh). Turns newly-ingested RTA transactions (redemptions, SIP
 * bounces) into automation events so the recipes chase them hands-off, and
 * reports AUM drift. Self-scheduled tick, same rationale as the ops scanner.
 */
scheduleDaily(
  "recon",
  "reconciliation-scanner",
  7,
  30,
  async () => {
    await runReconciliationScan();
    // Three-way holdings reconciliation right after — reconciles the freshly
    // ingested feed against the CRM ledger + live NAV and writes exceptions.
    await runHoldingsReconciliation();
  },
  "RECON_ON_BOOT"
);

/**
 * Market scanner — ticks hourly. Reads the configured index feed and, on a
 * qualifying NIFTY drop, fans out one `market.nifty_drop` event per
 * marketing-opted-in investor (the market_volatility_broadcast recipe consumes
 * it). No-ops when no index feed is configured. The per-day dedup index makes
 * the hourly cadence safe (at most one nudge per client per drop day).
 */
if (groups.includes("market")) {
  const tick = async () => {
    try {
      const r = await runMarketScan();
      if (r.qualified) {
        console.log(
          `[market-scanner] drop ${r.changePct}% ≤ ${r.thresholdPct}% — emitted ${r.emitted} nudge(s)`
        );
      }
    } catch (err) {
      console.error("[market-scanner] tick failed:", (err as Error).message);
    }
  };
  const interval = setInterval(tick, 60 * 60 * 1000); // hourly
  interval.unref?.();
  stops.push(() => clearInterval(interval));
  if (process.env.MARKET_SCAN_ON_BOOT === "1") void tick();
  console.log("[market-scanner] hourly market-drop watch armed");
}

/**
 * Live CAMS/KFin feed ingestion — polls the RTA drop folder every 15 minutes
 * and runs new files through the processor. No-ops when RTA_FEED_DIR is unset.
 * RTAs deliver daily; the short poll just means files are picked up promptly.
 */
if (groups.includes("feed")) {
  const tick = async () => {
    try {
      const r = await runFeedIngest();
      if (r.enabled && r.filesFound > 0) {
        console.log(`[feed-ingest] ${r.filesIngested} ingested, ${r.filesFailed} failed of ${r.filesFound} file(s)`);
      }
    } catch (err) {
      console.error("[feed-ingest] tick failed:", (err as Error).message);
    }
  };
  const interval = setInterval(tick, 15 * 60 * 1000); // every 15 min
  interval.unref?.();
  stops.push(() => clearInterval(interval));
  if (process.env.FEED_INGEST_ON_BOOT === "1") void tick();
  console.log("[feed-ingest] RTA drop-folder watch armed (15 min)");
}

/**
 * Scheduled auto-statements — once a day at 08:00 local, emails the live PDF
 * statement to every client whose cadence (monthly/quarterly) is due. The
 * per-period watermark means it sends each client at most once per period.
 */
scheduleDaily(
  "statements",
  "statement-scheduler",
  8,
  0,
  async () => {
    const r = await runStatementScheduler();
    if (r.sent > 0) console.log(`[statement-scheduler] sent ${r.sent} auto-statement(s)`);
  },
  "STATEMENTS_ON_BOOT"
);

// Last-resort safety net: a floating rejection or uncaught exception in any
// tick must NOT silently crash the whole worker (taking down every automation).
// Log + report; keep the process alive so PM2 doesn't churn-restart and lose a
// fixed-time window. A truly fatal error still surfaces loudly via captureError.
process.on("unhandledRejection", (reason) => {
  captureError("[worker] unhandledRejection", reason);
});
process.on("uncaughtException", (err) => {
  captureError("[worker] uncaughtException", err);
});

console.log(`✓ Worker process up. Groups: ${groups.join(", ")}`);

// Memory shape every 5 minutes (heap used / total / RSS / external, with the peaks since
// boot), so a heap cap for the worker can be chosen from measurements. Read-only; unref'd
// so it never keeps the process alive.
{
  const mb = (n: number) => Math.round(n / 1024 / 1024);
  let peakRss = 0;
  let peakHeap = 0;
  const logMem = () => {
    const m = process.memoryUsage();
    peakRss = Math.max(peakRss, m.rss);
    peakHeap = Math.max(peakHeap, m.heapUsed);
    console.log(
      `[mem] rss=${mb(m.rss)}MB heapUsed=${mb(m.heapUsed)}MB heapTotal=${mb(m.heapTotal)}MB external=${mb(m.external)}MB ` +
        `arrayBuffers=${mb(m.arrayBuffers)}MB heapLimit=${mb(v8.getHeapStatistics().heap_size_limit)}MB peakRss=${mb(peakRss)}MB peakHeap=${mb(peakHeap)}MB`
    );
  };
  setInterval(logMem, 5 * 60 * 1000).unref();
  setTimeout(logMem, 60 * 1000).unref();
}

const shutdown = async () => {
  console.log("Shutting down workers...");
  for (const stop of stops) {
    try {
      stop();
    } catch {}
  }
  process.exit(0);
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
