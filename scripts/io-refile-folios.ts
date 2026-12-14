/**
 * Investment Options: give folios back to the person the registrar names.
 *
 * KFintech's holdings statement has no PAN, so the 27 Nov 2026 import keyed its
 * rows on the mobile or email a family shares, and stood a PAN-less twin up
 * beside people the firm already had. The review list (JSON rows: folio id,
 * …, current client id at 8, target client id at 11, evidence at 14) was worked
 * out from the registrar files; rows marked "X" are for a person and are never
 * applied. History and SIPs move with the folio and an emptied placeholder is
 * merged into the client who took its folios (lib/rta/former-owners.ts) — the
 * ordinary merge, logged and reversible. A folio that has changed hands since
 * the list was made is skipped.
 *
 *   npx tsx scripts/io-refile-folios.ts --list <file.json>            # dry run
 *   npx tsx scripts/io-refile-folios.ts --list <file.json> --apply
 */
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { withTenant } from "../src/db/client";
import { recordAudit } from "../src/lib/audit";
import { recomputeInvestorsAum } from "../src/lib/finance/aum-persist";
import { ownersOfFolios, releaseFormerOwners } from "../src/lib/rta/former-owners";

const IO = "3a23335d-b507-4504-a215-b949785500c6";
const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const file = args[args.indexOf("--list") + 1];
type Row = { folioId: string; folio: string; from: string; to: string; why: string };

async function totals() {
  return withTenant(IO, async (tx) => (await tx.execute(sql`
    SELECT count(*)::int AS clients, count(*) FILTER (WHERE aum > 0)::int AS with_aum, round(sum(aum))::text AS aum,
           (SELECT round(sum(aum))::text FROM folios WHERE tenant_id = ${IO}::uuid) AS folio_aum
      FROM investors WHERE tenant_id = ${IO}::uuid AND deleted_at IS NULL AND merged_into_id IS NULL`)).rows[0]);
}

async function main() {
  const list: Row[] = (JSON.parse(readFileSync(file, "utf8")) as any[][])
    .filter((r) => !String(r[14]).startsWith("X"))
    .map((r) => ({ folioId: r[0], folio: r[1], from: r[8], to: r[11], why: r[14] }));
  console.log(APPLY ? "APPLY" : "dry run", "— rows to move:", list.length, JSON.stringify(await totals()));
  let moved = 0, changed = 0, merged = 0, history = 0;
  for (let i = 0; i < list.length; i += 100) {
    const part = list.slice(i, i + 100);
    await withTenant(IO, async (tx) => {
      const ids = sql.join(part.map((r) => sql`${r.folioId}::uuid`), sql`, `);
      const now = (await tx.execute(sql`SELECT id, investor_id FROM folios WHERE tenant_id = ${IO}::uuid AND id IN (${ids})${APPLY ? sql` FOR UPDATE` : sql``}`)).rows as Array<{ id: string; investor_id: string }>;
      const holder = new Map(now.map((r) => [r.id, r.investor_id]));
      const live = new Set(((await tx.execute(sql`
        SELECT id FROM investors WHERE tenant_id = ${IO}::uuid AND deleted_at IS NULL AND merged_into_id IS NULL
           AND id IN (${sql.join([...new Set(part.map((r) => r.to))].map((id) => sql`${id}::uuid`), sql`, `)})`)).rows as Array<{ id: string }>).map((r) => r.id));
      const todo = part.filter((r) => holder.get(r.folioId) === r.from && live.has(r.to));
      changed += part.length - todo.length;
      moved += todo.length;
      if (!APPLY || !todo.length) return;
      const before = await ownersOfFolios(tx, IO, todo.map((r) => r.folio));
      await tx.execute(sql`
        UPDATE folios f SET investor_id = v.to_id, updated_at = now()
          FROM (VALUES ${sql.join(todo.map((r) => sql`(${r.folioId}::uuid, ${r.to}::uuid)`), sql`, `)}) AS v(id, to_id)
         WHERE f.id = v.id AND f.tenant_id = ${IO}::uuid`);
      const s = await releaseFormerOwners(tx, IO, before, null);
      merged += s.merged; history += s.moved;
      await recomputeInvestorsAum(tx, todo.map((r) => r.to));
      await recordAudit(tx, { tenantId: IO, actorUserId: null, action: "folio.refiled_to_registrar_holder", entityType: "folio", entityId: null,
        meta: { moves: todo.map((r) => ({ folio: r.folio, from: r.from, to: r.to, why: r.why })) } });
    });
  }
  console.log(JSON.stringify({ moved, changedSinceList: changed, historyRowsMoved: history, placeholdersMerged: merged, after: await totals() }));
  process.exit(0);
}
main().catch((e) => { console.error("ERR", e?.message ?? e); process.exit(1); });
