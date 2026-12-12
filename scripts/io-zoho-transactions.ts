/**
 * Investment Options: book Zoho's Financial Transactions (held in task notes
 * since the November import) as confirmed Business entries, so the old CRM's
 * months show on the business lists, dashboards and targets.
 *
 * Writes entries and lines only: no SIP is registered (the SIP book is the
 * registrar's), no event is emitted and no one is notified. A row already
 * booked by this script (its Zoho id is on the line) or already entered by the
 * team (same client, type and amount within 3 days) is skipped, so a second run
 * adds nothing. Cancelled tasks are left out.
 *
 *   npx tsx scripts/io-zoho-transactions.ts            # dry run
 *   npx tsx scripts/io-zoho-transactions.ts --apply
 */
import { sql } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import { withTenant } from "../src/db/client";
import { businessEntries, businessEntryLines } from "../src/db/schema";
import { recordAudit } from "../src/lib/audit";
import { computeTotals, normalizeLine } from "../src/lib/business/entry-input";
import { groupIntoEntries, parseZohoTransactions, type ZohoTxn } from "../src/lib/imports/zoho/io/financial-transactions";

const IO = "3a23335d-b507-4504-a215-b949785500c6";
const APPLY = process.argv.includes("--apply");
const norm = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/\b(plan|option|fund|scheme|reg|regular|growth|gr)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();

type Item = { investorId: string | null; client: string | null; rmId: string | null; taskId: string; row: ZohoTxn };

async function main() {
  const out = await withTenant(IO, async (tx) => {
    if (!APPLY) await tx.execute(sql`SET TRANSACTION READ ONLY`);
    const tasks = (await tx.execute(sql`
      SELECT t.id, t.remarks, t.description, i.id AS investor_id, i.name, i.rm_id, t.assignee_id
        FROM tasks t
        LEFT JOIN investors i ON i.id = COALESCE(t.related_investor_id, CASE WHEN t.subject_type = 'investor' THEN t.subject_id END) AND i.tenant_id = t.tenant_id
       WHERE t.tenant_id = ${IO}::uuid AND t.deleted_at IS NULL AND t.status <> 'cancelled'
         AND (t.remarks ILIKE '%Transaction (Zoho)%' OR t.description ILIKE '%Transaction (Zoho)%')
    `)).rows as any[];
    const items: Item[] = [];
    const seen = new Set<string>();
    let incomplete = 0, noClient = 0;
    for (const t of tasks) {
      const p = parseZohoTransactions(`${t.remarks ?? ""}\n${t.description ?? ""}`);
      incomplete += p.incomplete;
      for (const row of p.rows) {
        if (seen.has(row.zohoId)) continue;
        seen.add(row.zohoId);
        if (!t.investor_id) { noClient++; continue; }
        items.push({ investorId: t.investor_id, client: t.name, rmId: t.rm_id ?? t.assignee_id, taskId: t.id, row });
      }
    }
    const booked = (await tx.execute(sql`
      SELECT e.investor_id, l.txn_type, l.amount::float8 AS amount, to_char(e.business_date, 'YYYY-MM-DD') AS d, l.notes
        FROM business_entry_lines l JOIN business_entries e ON e.id = l.entry_id
       WHERE e.tenant_id = ${IO}::uuid AND e.status <> 'cancelled'
    `)).rows as Array<{ investor_id: string | null; txn_type: string; amount: number; d: string; notes: string | null }>;
    const doneIds = new Set(booked.map((b) => /Zoho (\d{10,})/.exec(b.notes ?? "")?.[1]).filter(Boolean));
    const day = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;
    const kind = (t: string) => (t === "additional_purchase" ? "lumpsum" : t);
    let already = 0, byTeam = 0;
    const fresh = items.filter((it) => {
      if (doneIds.has(it.row.zohoId)) { already++; return false; }
      const twin = booked.some((b) => b.investor_id === it.investorId && kind(b.txn_type) === it.row.type && Math.abs(b.amount - it.row.amount) < 1 && Math.abs(day(b.d) - day(it.row.date)) <= 3);
      if (twin) byTeam++;
      return !twin;
    });

    const master = (await tx.execute(sql`
      SELECT s.scheme_code, s.scheme_name, s.category, s.plan, COALESCE(a.name, s.amc_code) AS amc
        FROM scheme_master s LEFT JOIN amc_master a ON a.tenant_id = s.tenant_id AND a.code = s.amc_code
       WHERE s.tenant_id = ${IO}::uuid AND s.is_active`)).rows as any[];
    const byName = new Map<string, any[]>();
    for (const s of master) if (!/\bdirect\b|idcw|dividend(?![\s-]*yield)/i.test(s.scheme_name)) { const k = norm(s.scheme_name); byName.set(k, [...(byName.get(k) ?? []), s]); }
    const find = (name: string) => { const hits = byName.get(norm(name)) ?? []; return new Set(hits.map((h) => h.scheme_code)).size === 1 ? hits[0] : null; };

    const entries = groupIntoEntries(fresh);
    const sum: Record<string, { n: number; amount: number }> = {}, months: Record<string, number> = {};
    let coded = 0;
    for (const group of entries) {
      const head = group[0];
      const lines = group.map((g) => {
        const s = find(g.row.scheme);
        if (s) coded++;
        (sum[g.row.type] ??= { n: 0, amount: 0 }).n++;
        sum[g.row.type].amount += g.row.amount;
        months[g.row.date.slice(0, 7)] = (months[g.row.date.slice(0, 7)] ?? 0) + g.row.amount;
        return { ...normalizeLine({
          schemeCode: s?.scheme_code ?? null, schemeName: g.row.scheme.slice(0, 250), amcName: s?.amc ?? null, assetCategory: s?.category ?? null,
          txnType: g.row.type, amount: g.row.amount, frequency: g.row.frequency, sipDate: undefined, fromSchemeName: g.row.fromScheme, folioNo: g.row.folio,
        }), notes: `Zoho ${g.row.zohoId}` };
      });
      if (!APPLY) continue;
      const totals = computeTotals(lines);
      const entryId = uuid();
      await tx.insert(businessEntries).values({
        id: entryId, tenantId: IO, investorId: head.investorId, clientName: head.client ?? "Client", productType: "mutual_fund",
        businessDate: head.row.date, status: "confirmed", rmId: head.rmId, totalAmount: String(totals.total), assetBreakup: totals.assetBreakup,
        liquidNet: String(totals.liquidNet), notes: "Imported from Zoho CRM (Financial Transactions)", createdById: null,
      });
      await tx.insert(businessEntryLines).values(lines.map((l, i) => ({
        id: uuid(), tenantId: IO, entryId, schemeCode: l.schemeCode ?? null, schemeName: l.schemeName, amcName: l.amcName ?? null,
        assetCategory: l.assetCategory ?? null, assetClass: l.assetClass, txnType: l.txnType, amount: String(l.amount), frequency: l.frequency ?? null,
        fromSchemeName: l.fromSchemeName ?? null, fromAssetClass: l.fromAssetClass ?? null, folioNo: l.folioNo ?? null, notes: l.notes, sortOrder: i,
      })));
    }
    if (APPLY && entries.length) await recordAudit(tx, { tenantId: IO, actorUserId: null, action: "business_entry.bulk_import", entityType: "business_entry", entityId: null, meta: { source: "zoho_financial_transactions", entries: entries.length, lines: fresh.length } });
    return { mode: APPLY ? "APPLIED" : "dry run", tasks: tasks.length, transactions: items.length + noClient, incomplete, noClient, already, enteredByTeam: byTeam, entries: entries.length, lines: fresh.length, schemeFoundInMaster: coded, byType: sum, byMonth: months };
  });
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
}
main().catch((e) => { console.error("ERR", e?.message ?? e); process.exit(1); });
