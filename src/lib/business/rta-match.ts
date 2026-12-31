/**
 * Booked business vs the RTA — load, decide (rta-match-core.ts), save.
 *
 * Runs after every RTA import (workers/rta-import-worker.ts) and nightly
 * (workers/daily-ops-scanner.ts), and by hand (scripts/match-business-rta.ts).
 * It only re-decides lines that are still open — pending, not found, or
 * rejected within the search window (a payment retried the next day can still
 * turn a rejection into business) — so a settled line stays settled and a
 * second run changes nothing. With the firm's rtaRecheckMismatch flag an
 * "amount differs" line is open too: inside the search window (a corrected or
 * later registrar record can still arrive), and at any age once the record it
 * matched is gone or now carries another amount. Editing an entry replaces its lines, which
 * starts them over as pending; an entry moved back to draft or cancelled
 * lets go of its RTA records so another booking can claim them.
 *
 * What the outcome is FOR (lib/metrics/entries.ts): targets count booked
 * business, a rejected line subtracted on its rejection date (or dropped from
 * its booking date — the firm's choice); incentives count only what the RTA
 * processed.
 */

import { sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { loadDashboardThresholds } from "@/lib/dashboard/thresholds";
import { getLedgerCoverage } from "@/lib/metrics/business";
import { indiaToday } from "@/lib/dashboards/system/period";
import { loadTenantLicense } from "@/lib/auth/license";
import {
  addDays, SEARCH_DAYS, settleLines,
  type MatchBounce, type MatchCeased, type MatchLine, type MatchTxn, type RtaLineStatus, type StopEvidence,
} from "./rta-match-core";

export type MatchSummary = { checked: number } & Record<RtaLineStatus, number>;

/** Read folios as people type them, and settle SIP stops from the register and the instalments. */
export const RTA_ENTRY_CHECK_FLAG = "rtaEntryCheck";

const idsJson = (ids: string[]) => JSON.stringify(ids);

export async function matchBookedBusiness(
  tx: Tx,
  tenantId: string,
  opts: { today?: string } = {},
): Promise<MatchSummary> {
  const today = opts.today ?? indiaToday();
  const summary: MatchSummary = {
    checked: 0, pending: 0, confirmed: 0, mismatch: 0, rejected: 0, not_found: 0, not_applicable: 0,
  };
  const thresholds = await loadDashboardThresholds(tx);
  const flags = (await loadTenantLicense(tenantId)).featureFlags ?? {};
  const recheckMismatch = flags.rtaRecheckMismatch === true;
  const entryCheck = flags[RTA_ENTRY_CHECK_FLAG] === true;
  const windowStart = addDays(today, -SEARCH_DAYS);

  // An entry that no longer counts lets go of the RTA records it held.
  await tx.execute(sql`
    DELETE FROM business_entry_rta_matches m
     USING business_entry_lines l, business_entries e
     WHERE m.tenant_id = ${tenantId}::uuid AND l.id = m.line_id AND e.id = l.entry_id
       AND e.status NOT IN ('confirmed', 'emailed')
  `);

  // The open lines of counted entries.
  const open = (await tx.execute(sql`
    SELECT l.id, e.investor_id, e.product_type,
           to_char(e.business_date, 'YYYY-MM-DD') AS business_date,
           l.txn_type, l.type_label, l.scheme_name, l.from_scheme_name,
           COALESCE(l.folio_no, e.folio_no) AS folio_no, l.amount,
           l.frequency, to_char(l.sip_start_date, 'YYYY-MM-DD') AS sip_start
      FROM business_entry_lines l
      JOIN business_entries e ON e.id = l.entry_id
     WHERE l.tenant_id = ${tenantId}::uuid AND e.tenant_id = ${tenantId}::uuid
       AND e.status IN ('confirmed', 'emailed')
       AND (l.rta_status IN ('pending', 'not_found')
            OR (l.rta_status = 'rejected' AND e.business_date >= ${windowStart}::date)
            OR (${recheckMismatch} AND l.rta_status = 'mismatch'
                AND (e.business_date >= ${windowStart}::date
                     OR NOT EXISTS (SELECT 1 FROM business_entry_rta_matches m
                                      JOIN transactions t ON t.id = m.transaction_id
                                     WHERE m.line_id = l.id
                                       AND t.amount IS NOT DISTINCT FROM l.rta_amount))))
  `)).rows as Array<{
    id: string; investor_id: string | null; product_type: string; business_date: string;
    txn_type: string; type_label: string | null; scheme_name: string; from_scheme_name: string | null; folio_no: string | null; amount: string | null;
    frequency: string | null; sip_start: string | null;
  }>;
  if (!open.length) return summary;

  const lines: MatchLine[] = open.map((r) => ({
    id: r.id,
    investorId: r.investor_id,
    productType: r.product_type,
    businessDate: r.business_date,
    txnType: r.txn_type,
    typeLabel: r.type_label,
    schemeName: r.scheme_name,
    fromSchemeName: r.from_scheme_name,
    folioNo: r.folio_no,
    amount: Number(r.amount ?? 0),
    frequency: r.frequency,
    sipStart: r.sip_start,
  }));

  // Their current links are decided again with them.
  await tx.execute(sql`
    DELETE FROM business_entry_rta_matches
     WHERE tenant_id = ${tenantId}::uuid
       AND line_id IN (SELECT jsonb_array_elements_text(${idsJson(lines.map((l) => l.id))}::jsonb)::uuid)
  `);

  // What the RTA has for those clients around those dates, not settling another line.
  const investorIds = [...new Set(lines.map((l) => l.investorId).filter((x): x is string => !!x))];
  const dates = lines.map((l) => l.businessDate).sort();
  const from = addDays(dates[0], -1);
  // A SIP can start later than the search window (its line then waits for it).
  const windowEnd = addDays(dates[dates.length - 1], SEARCH_DAYS);
  const to = entryCheck && today > windowEnd ? today : windowEnd;
  let txns: MatchTxn[] = [];
  let bounces: MatchBounce[] = [];
  if (investorIds.length) {
    const clients = idsJson(investorIds);
    txns = ((await tx.execute(sql`
      SELECT t.id, t.investor_id, t.type, t.status, to_char(t.order_date, 'YYYY-MM-DD') AS order_date,
             t.amount, t.scheme_name, t.folio_number, t.reason_description
        FROM transactions t
       WHERE t.tenant_id = ${tenantId}::uuid
         AND t.investor_id IN (SELECT jsonb_array_elements_text(${clients}::jsonb)::uuid)
         AND t.order_date >= ${from}::date AND t.order_date <= ${to}::date
         AND NOT EXISTS (SELECT 1 FROM business_entry_rta_matches m WHERE m.transaction_id = t.id)
    `)).rows as Array<Record<string, string | null>>).map((r) => ({
      id: r.id!,
      investorId: r.investor_id!,
      type: r.type!,
      status: r.status!,
      orderDate: r.order_date!,
      amount: r.amount == null ? null : Number(r.amount),
      schemeName: r.scheme_name,
      folioNumber: r.folio_number,
      reason: r.reason_description,
    }));
    bounces = ((await tx.execute(sql`
      SELECT investor_id, scheme_name, folio_number,
             to_char(rejection_date, 'YYYY-MM-DD') AS rejection_date, rejection_amount, rejection_reason
        FROM sip_rejections
       WHERE tenant_id = ${tenantId}::uuid
         AND investor_id IN (SELECT jsonb_array_elements_text(${clients}::jsonb)::uuid)
         AND rejection_date >= ${from}::date AND rejection_date <= ${to}::date
    `)).rows as Array<Record<string, string | null>>).map((r) => ({
      investorId: r.investor_id!,
      schemeName: r.scheme_name,
      folioNumber: r.folio_number,
      rejectionDate: r.rejection_date!,
      amount: Number(r.rejection_amount ?? 0),
      reason: r.rejection_reason,
    }));
  }

  const stopEvidence = entryCheck ? await loadStopEvidence(tx, tenantId, lines, today) : undefined;
  const coverage = await getLedgerCoverage(tx, tenantId);
  const outcomes = settleLines(lines, txns, bounces, {
    today,
    ledgerLast: coverage.last,
    notFoundDays: thresholds.rtaNotFoundDays,
    sipNotFoundDays: thresholds.rtaSipNotFoundDays,
    looseFolios: entryCheck,
    stopEvidence,
  });

  await tx.execute(sql`
    UPDATE business_entry_lines l
       SET rta_status = v.status, rta_status_at = v.status_at, rta_amount = v.rta_amount,
           rta_note = v.note, rta_checked_at = now()
      FROM jsonb_to_recordset(${JSON.stringify(outcomes.map((o) => ({
        id: o.lineId, status: o.status, status_at: o.statusAt, rta_amount: o.rtaAmount, note: o.note,
      })))}::jsonb) AS v(id uuid, status text, status_at date, rta_amount numeric, note text)
     WHERE l.id = v.id AND l.tenant_id = ${tenantId}::uuid
  `);
  const links = outcomes.flatMap((o) => o.txnIds.map((t) => ({ line_id: o.lineId, transaction_id: t })));
  if (links.length) {
    await tx.execute(sql`
      INSERT INTO business_entry_rta_matches (tenant_id, line_id, transaction_id)
      SELECT ${tenantId}::uuid, v.line_id, v.transaction_id
        FROM jsonb_to_recordset(${JSON.stringify(links)}::jsonb) AS v(line_id uuid, transaction_id uuid)
      ON CONFLICT (transaction_id) DO NOTHING
    `);
  }

  summary.checked = outcomes.length;
  for (const o of outcomes) summary[o.status] += 1;
  return summary;
}

/** What the registrar says about the SIPs these entries stopped. */
async function loadStopEvidence(tx: Tx, tenantId: string, lines: MatchLine[], today: string): Promise<StopEvidence | undefined> {
  const stops = lines.filter((l) => l.txnType === "sip_stop" && l.investorId && l.productType === "mutual_fund");
  if (!stops.length) return undefined;
  const clients = idsJson([...new Set(stops.map((l) => l.investorId!))]);
  const from = addDays(stops.map((l) => l.businessDate).sort()[0], -SEARCH_DAYS);
  // Only a SIP the register ended: its remark opens with the registrar's name
  // (lib/rta/sip-registrar-status.ts). One the CRM stopped by itself proves nothing.
  const ended = (await tx.execute(sql`
    SELECT id, investor_id, scheme_name, folio_number, amount, remarks, to_char(updated_at, 'YYYY-MM-DD') AS seen
      FROM sips
     WHERE tenant_id = ${tenantId}::uuid AND status = 'stopped'
       AND investor_id IN (SELECT jsonb_array_elements_text(${clients}::jsonb)::uuid)
       AND remarks ~ '^(CAMS|KFintech|Registrar): '
  `)).rows as Array<Record<string, string | null>>;
  const ceased: MatchCeased[] = ended.map((r) => ({
    sipId: r.id!, investorId: r.investor_id!, schemeName: r.scheme_name, folioNumber: r.folio_number,
    amount: Number(r.amount ?? 0), on: ceasedOn(r.remarks) ?? r.seen!, who: (r.remarks ?? "").split(":")[0],
  }));
  const debits = ((await tx.execute(sql`
    SELECT id, investor_id, type, status, to_char(order_date, 'YYYY-MM-DD') AS order_date, amount, scheme_name, folio_number, amc_name
      FROM transactions
     WHERE tenant_id = ${tenantId}::uuid AND type = 'sip' AND status IN ('processed', 'successful')
       AND investor_id IN (SELECT jsonb_array_elements_text(${clients}::jsonb)::uuid)
       AND order_date >= ${from}::date
  `)).rows as Array<Record<string, string | null>>).map((r) => ({
    id: r.id!, investorId: r.investor_id!, type: r.type!, status: r.status!, orderDate: r.order_date!,
    amount: r.amount == null ? null : Number(r.amount), schemeName: r.scheme_name, folioNumber: r.folio_number, reason: null, amcName: r.amc_name,
  }));
  const reach = (await tx.execute(sql`
    SELECT amc_name, to_char(MAX(order_date), 'YYYY-MM-DD') AS last
      FROM transactions
     WHERE tenant_id = ${tenantId}::uuid AND type = 'sip' AND status IN ('processed', 'successful')
       AND order_date >= ${from}::date AND order_date <= ${today}::date AND amc_name IS NOT NULL
     GROUP BY amc_name
  `)).rows as Array<{ amc_name: string; last: string }>;
  return { ceased, debits, reach: new Map(reach.map((r) => [r.amc_name, r.last])) };
}

/** "CAMS: Terminated · ceased 12 Mar 2026" → 2026-03-12. */
export function ceasedOn(remark: string | null): string | null {
  const m = /· ceased (\d{1,2}) ([A-Z][a-z]{2}) (\d{4})/.exec(remark ?? "");
  if (!m) return null;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].indexOf(m[2]);
  return month < 0 ? null : `${m[3]}-${String(month + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

/** After an RTA import. Best effort: a failure here never fails the import. */
export async function matchBookedBusinessAfterImport(tenantId: string | undefined): Promise<void> {
  if (!tenantId) return;
  try {
    await withTenant(tenantId, (tx) => matchBookedBusiness(tx, tenantId));
  } catch (e) {
    console.error("[rta-match] matching booked business after import failed", tenantId, (e as Error)?.message);
  }
}
