/**
 * Why a firm's SIP book and net business read what they read — every firm, one pass, READ ONLY.
 *
 *   docker exec app-worker-1 npx tsx scripts/review-firm-figures.ts                 # every firm
 *   docker exec app-worker-1 npx tsx scripts/review-firm-figures.ts --firm ahpal    # one firm
 *
 * SIP book: what the book holds, the newest WHOLE register of each registrar and where its live SIPs went, how many
 * daily "changes only" files came after it, registers refused for their password, and what the transaction feed debited
 * that the book lacks.
 * Net business (dashboards read BUSINESS ENTRIES, never the registrar's files): this month and the two before it —
 * booked, taken back because the registrar rejected it, still in draft (not counted) — beside what the registrar processed.
 *
 * Writes nothing. Prints firm names, counts and rupees only: no client, PAN, folio or password.
 */
import "dotenv/config";
import { sql } from "drizzle-orm";
process.env.ALLOW_SYSTEM_TX ||= "1";

const at = process.argv.indexOf("--firm");
const FIRM = at > 0 ? String(process.argv[at + 1] ?? "").toLowerCase() : "";
const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const rs = (v: unknown) => {
  const x = n(v), a = Math.abs(x), s = x < 0 ? "-" : "";
  return a >= 1e7 ? `${s}Rs ${(a / 1e7).toFixed(2)} Cr` : a >= 1e5 ? `${s}Rs ${(a / 1e5).toFixed(2)} L` : `${s}Rs ${Math.round(a).toLocaleString("en-IN")}`;
};

async function main() {
  const { withSystem, withTenant } = await import("@/db/client");
  const { getSipBook } = await import("@/lib/metrics/sip");
  const { loadSipReconciliation, reconciliationNotes } = await import("@/lib/metrics/sip-reconcile");
  const { summaryHeadline, summaryNotes } = await import("@/lib/rta/sip-register-summary");
  const { getBookedBusiness } = await import("@/lib/metrics/entries");
  const { getMonthlyFlows, getLedgerCoverage } = await import("@/lib/metrics/business");

  const today = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
  const months = [2, 1, 0].map((back) => {
    const d = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 - back, 1));
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    return { from: d.toISOString().slice(0, 10), to: back === 0 ? today : last };
  });

  const firms = (await withSystem(async (tx) => (await tx.execute(sql`
    SELECT t.id, COALESCE(NULLIF(t.display_name, ''), t.legal_name) AS name FROM tenants t
     WHERE t.deleted_at IS NULL AND EXISTS (SELECT 1 FROM rta_file_imports f WHERE f.tenant_id = t.id AND f.deleted_at IS NULL)
     ORDER BY 2`)).rows)) as Array<{ id: string; name: string }>;

  for (const f of firms.filter((x) => !FIRM || x.name.toLowerCase().includes(FIRM))) {
    console.log(`\n${"=".repeat(100)}\n${f.name}\n${"=".repeat(100)}`);
    try {
      await withTenant(f.id, async (tx) => {
        await tx.execute(sql`SET LOCAL statement_timeout = '120s'`);
        const scope = { tenantId: f.id };
        const book = await getSipBook(tx, scope);
        const rec = await loadSipReconciliation(tx, f.id);
        console.log(`SIP BOOK        ${rs(book.monthly)} a month · ${book.sips} SIPs · ${book.clients} clients`);
        console.log(`  Feed debited  ${rs(rec.debited.amount)} over ${rec.debited.sips} monthly SIPs in the last 45 days`);
        const small = (await tx.execute(sql`
          SELECT source, count(*)::int AS files, sum(rows_total)::int AS rows,
                 count(*) FILTER (WHERE rows_total = 0)::int AS blank
            FROM rta_file_imports WHERE deleted_at IS NULL AND kind = 'monthly_sip_book' AND status IN ('completed', 'partial')
             AND created_at > now() - interval '30 days' GROUP BY source`)).rows as Array<Record<string, unknown>>;
        for (const g of rec.registers) {
          const s = small.find((x) => x.source === g.source);
          console.log(`  ${g.source.toUpperCase().padEnd(9)} files in 30 days: ${n(s?.files)} (${n(s?.rows)} rows, ${n(s?.blank)} empty) · refused: ${g.refused} · last whole register: ${g.fullImportedAt?.slice(0, 10) ?? "none in 180 days"}`);
          if (g.summary) for (const line of [summaryHeadline(g.summary), ...summaryNotes(g.summary)]) console.log(`              ${line}`);
        }
        for (const note of reconciliationNotes(rec, today)) console.log(`  - ${note}`);
        const closed = (await tx.execute(sql`
          SELECT count(*)::int AS n, COALESCE(sum(s.amount), 0) AS amt FROM sips s
           WHERE s.tenant_id = ${f.id}::uuid AND s.status IN ('stopped', 'completed')
             AND s.folio_number IN (
               SELECT t.folio_number FROM transactions t WHERE t.tenant_id = ${f.id}::uuid AND t.type = 'sip'
                  AND t.status IN ('processed', 'successful') AND t.order_date >= current_date - 45
                  AND t.scheme_name = s.scheme_name AND abs(t.amount - s.amount) <= s.amount * 0.01)
             AND NOT EXISTS (SELECT 1 FROM sips a WHERE a.tenant_id = s.tenant_id AND a.status = 'active'
                  AND a.folio_number = s.folio_number AND a.scheme_name = s.scheme_name)`)).rows[0] as Record<string, unknown>;
        console.log(`  Closed in the CRM but debited in the last 45 days: ${n(closed?.n)} SIPs, ${rs(closed?.amt)}`);

        const cover = await getLedgerCoverage(tx, f.id);
        console.log(`NET BUSINESS    (from Business Entries; registrar ledger reaches ${cover.last ?? "nothing"})`);
        for (const m of months) {
          const b = (await getBookedBusiness(tx, scope, m)).current;
          const r = (await getMonthlyFlows(tx, scope, m)).reduce((x, y) => ({ gross: x.gross + y.gross, redemption: x.redemption + y.redemption }), { gross: 0, redemption: 0 });
          const x = (await tx.execute(sql`
            SELECT COALESCE(sum(l.amount) FILTER (WHERE e.status IN ('confirmed', 'emailed') AND l.rta_status = 'rejected'
                     AND l.rta_status_at BETWEEN ${m.from}::date AND ${m.to}::date AND l.txn_type NOT IN ('redemption', 'swp', 'sip_stop')), 0) AS taken_back,
                   count(DISTINCT e.id) FILTER (WHERE e.status = 'draft' AND e.business_date BETWEEN ${m.from}::date AND ${m.to}::date)::int AS drafts,
                   COALESCE(sum(l.amount) FILTER (WHERE e.status = 'draft' AND e.business_date BETWEEN ${m.from}::date AND ${m.to}::date), 0) AS draft_amt
              FROM business_entries e JOIN business_entry_lines l ON l.entry_id = e.id
             WHERE e.tenant_id = ${f.id}::uuid`)).rows[0] as Record<string, unknown>;
          console.log(`  ${m.from.slice(0, 7)}  booked: in ${b ? rs(b.gross) : "-"}, out ${b ? rs(b.redemption) : "-"}, NET ${b ? rs(b.net) : "none recorded"}`
            + ` | taken back (registrar rejected) ${rs(x.taken_back)} | drafts not counted ${n(x.drafts)} (${rs(x.draft_amt)})`
            + ` | registrar: in ${rs(r.gross)}, out ${rs(r.redemption)}, NET ${rs(r.gross - r.redemption)}`);
        }
      });
    } catch (e) {
      console.log(`  could not be read: ${(e as { cause?: Error }).cause?.message ?? (e as Error).message}`);
    }
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
