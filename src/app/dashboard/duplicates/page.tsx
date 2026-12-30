import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import Link from "next/link";
import { eq, sql } from "drizzle-orm";
import { Copy, ShieldCheck, Info } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { maskAmounts } from "@/lib/investors/amounts";
import { canMergeClients, MERGE_FORBIDDEN } from "@/lib/investors/merge-access";
import { DuplicateGroup, FamilyDuplicateGroup, SharedContactGroup, UndoMergeButton } from "@/components/investors/DuplicateMerge";
import { DuplicateSearch } from "@/components/investors/DuplicateSearch";
import { familyMatches, filterGroups } from "@/lib/investors/duplicate-search";
import { ignoredDuplicates } from "@/db/schema";
import { formatDate } from "@/lib/format";
import { DUPLICATE_RULES, loadClientDuplicateClusters } from "@/lib/investors/duplicate-clusters";
import { investorScopeSql } from "@/lib/investors/access";
import { familyScopeSql } from "@/lib/families/access";

export const dynamic = "force-dynamic";


type Tab = "duplicates" | "shared" | "families";

type FamRow = { gkey: string; id: string; name: string; member_count: number; family_aum: number | null };
type RecentMerge = {
  id: string; created_at: string; reversible: boolean; source: string;
  survivor_id: string; survivor_name: string; loser_name: string; by_name: string | null;
};

export default async function DuplicatesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  if (!canMergeClients(session)) {
    return <div className="max-w-2xl card-surface p-8 text-center text-sm text-muted-foreground">Duplicate detection &amp; merge needs the &ldquo;Merge and unmerge clients&rdquo; permission.</div>;
  }
  const sp = await searchParams;
  // ?module=family is the old link to the families view.
  const tab: Tab = sp.tab === "shared" ? "shared" : sp.tab === "families" || sp.module === "family" ? "families" : "duplicates";

  const { dupe, fam, ignoredList, recent } = await withTenant(session.tenantId, async (tx) => {
    // Data scope: only clients / families in the viewer's book.
    const famScope = await familyScopeSql(tx, session, "f");
    const clientScope = await investorScopeSql(tx, session, "i");
    const survivorScope = await investorScopeSql(tx, session, "s");
    const famRes = await tx.execute(sql`
      WITH base AS (
        SELECT f.id, COALESCE(f.family_name, f.head_name) AS name,
               lower(trim(COALESCE(f.family_name, f.head_name))) AS nkey,
               COUNT(i.id) FILTER (WHERE i.status = 'active')::int AS member_count,
               COALESCE(SUM(i.aum::numeric) FILTER (WHERE i.status = 'active'), 0)::numeric AS family_aum
        FROM families f LEFT JOIN investors i ON i.family_id = f.id
        WHERE f.tenant_id = ${session.tenantId}::uuid AND ${famScope}
        GROUP BY f.id
      )
      SELECT nkey AS gkey, id, name, member_count, family_aum FROM base b
      WHERE nkey <> '' AND (SELECT count(*) FROM base b2 WHERE b2.nkey = b.nkey) > 1
    `);

    // Both client tabs, by the rules in lib/investors/duplicate-clusters.
    const dupe = await loadClientDuplicateClusters(tx, session.tenantId, clientScope);

    // Families only — the client loader applies its own ignored pairs.
    const ignored = await tx
      .select({ key1: ignoredDuplicates.key1, key2: ignoredDuplicates.key2, entityType: ignoredDuplicates.entityType })
      .from(ignoredDuplicates)
      // Tenant predicate — under the RLS-bypass model this would otherwise read
      // every tenant's ignored pairs.
      .where(eq(ignoredDuplicates.tenantId, session.tenantId));

    // Merges still inside the 7-day undo window.
    const recentRes = await tx.execute(sql`
      SELECT m.id, m.created_at, m.reversible, m.source,
             m.survivor_id, s.name AS survivor_name, l.name AS loser_name, u.name AS by_name
        FROM investor_merges m
        JOIN investors s ON s.id = m.survivor_id
        JOIN investors l ON l.id = m.loser_id
        LEFT JOIN users u ON u.id = m.merged_by_id
       WHERE m.tenant_id = ${session.tenantId}::uuid
         AND m.reversed_at IS NULL
         AND m.created_at > now() - interval '7 days'
         AND ${survivorScope}
       ORDER BY m.created_at DESC
       LIMIT 50
    `);

    return {
      dupe: maskAmounts(session, dupe),
      fam: maskAmounts(session, famRes.rows as FamRow[]),
      ignoredList: ignored,
      recent: recentRes.rows as RecentMerge[],
    };
  });

  const isIgnoredPair = (id1: string, id2: string, type: "client" | "family") => {
    const [k1, k2] = id1 < id2 ? [id1, id2] : [id2, id1];
    return ignoredList.some((ig) => ig.entityType === type && ig.key1 === k1 && ig.key2 === k2);
  };
  const isClusterIgnored = (members: { id: string }[], type: "client" | "family") => {
    if (members.length < 2) return true;
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        if (!isIgnoredPair(members[i].id, members[j].id, type)) return false;
      }
    }
    return true;
  };

  // The search box (?q=): groups with at least one matching record, shown whole.
  const q = (sp.q ?? "").trim().slice(0, 100);
  const dupClusters = filterGroups(dupe.clusters, q);
  const sharedClusters = filterGroups(dupe.shared, q);

  const famGroups = new Map<string, FamRow[]>();
  for (const row of fam) {
    if (!famGroups.has(row.gkey)) famGroups.set(row.gkey, []);
    famGroups.get(row.gkey)!.push(row);
  }
  const famClusters = [...famGroups.entries()]
    .map(([gkey, members]) => ({ gkey, members }))
    .filter((g) => g.members.length > 1)
    .filter((g) => !isClusterIgnored(g.members, "family"))
    .filter((g) => !q || g.members.some((m) => familyMatches(m.name, q)));

  const count = (kind: string, list: { kind: string }[]) => list.filter((g) => g.kind === kind).length;
  const TABS: Array<{ key: Tab; label: string; n: number }> = [
    { key: "duplicates", label: "Duplicates", n: dupClusters.length },
    { key: "shared", label: "Shared contact details", n: sharedClusters.length },
    { key: "families", label: "Families", n: famClusters.length },
  ];

  const tabHref = (key: Tab) => {
    const p = new URLSearchParams();
    if (key !== "duplicates") p.set("tab", key);
    if (q) p.set("q", q);
    const s = p.toString();
    return s ? `/dashboard/duplicates?${s}` : "/dashboard/duplicates";
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeaderCard
        title={<><Copy className="size-6 text-muted-foreground" /> Find Duplicates</>}
      />

      <DuplicateSearch initial={q} />

      <nav aria-label="Duplicate views" className="border-b border-border">
        <ul className="-mb-px flex gap-1 overflow-x-auto">
          {TABS.map((t) => {
            const active = tab === t.key;
            return (
              <li key={t.key}>
                <Link
                  href={tabHref(t.key)}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex h-10 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors ${
                    active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t.label}
                  <span className="tabular-nums text-xs text-muted-foreground">({t.n})</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {tab === "duplicates" && (
        <>
          {dupClusters.length === 0 ? (
            q ? (
              <Clean title={`No duplicate group matches “${q}”.`} hint="Search looks at the name (any word order), PAN, mobile number and email of every record in a group." />
            ) : (
              <Clean
                title="No duplicate clients found."
                hint="No two records share a PAN, or a name that nothing on the records tells apart."
              />
            )
          ) : (
            <>
              <div className="flex flex-wrap gap-2 text-xs">
                {DUPLICATE_RULES.filter(([k]) => count(k, dupClusters) > 0).map(([k, label]) => (
                  <span key={k} className="chip bg-secondary">{label}: <strong className="ml-1">{count(k, dupClusters)}</strong></span>
                ))}
              </div>
              <div className="space-y-3">
                {dupClusters.map((c) => <DuplicateGroup key={`${c.kind}-${c.gkey}`} kind={c.kind} gkey={c.gkey} members={c.members} />)}
              </div>
            </>
          )}

          {recent.length > 0 && (
            <section aria-labelledby="recent-merges" className="card-surface overflow-hidden">
              <div className="border-b border-border px-4 py-2.5">
                <h2 id="recent-merges" className="text-sm font-semibold">Merged in the last 7 days</h2>
                <p className="text-xs text-muted-foreground">A merge can be undone here for 7 days: the moved folios, transactions and history go back to the retired record.</p>
              </div>
              <ul className="divide-y divide-border">
                {recent.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{m.loser_name}</span>
                      <span className="text-muted-foreground"> merged into </span>
                      <Link href={`/dashboard/investors/${m.survivor_id}`} className="font-medium hover:underline">{m.survivor_name}</Link>
                      <span className="block text-xs text-muted-foreground">
                        {formatDate(m.created_at, "dateTime")}
                        {m.by_name ? ` · by ${m.by_name}` : m.source === "system" ? " · automatic" : ""}
                      </span>
                    </span>
                    {m.reversible ? (
                      <UndoMergeButton mergeId={m.id} label={`${m.loser_name} → ${m.survivor_name}`} />
                    ) : (
                      <span className="text-xs text-muted-foreground" title="The merge moved too many rows to record them one by one">Can’t be undone automatically</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {tab === "shared" && (
        <>
          <div className="flex items-start gap-2 rounded-lg border border-border bg-secondary/40 px-3 py-2.5 text-xs text-muted-foreground">
            <Info className="size-4 shrink-0 mt-0.5" aria-hidden />
            <p>
              These records share a phone number or email — a family, an HUF and its karta, or one office managing several accounts.
              That alone does not make them one person. Where the PANs differ they are different people and cannot be merged.
            </p>
          </div>
          {sharedClusters.length === 0 ? (
            q ? (
              <Clean title={`No shared-contact group matches “${q}”.`} hint="Search looks at the name, PAN, mobile number and email of every record in a group." />
            ) : (
              <Clean title="No shared contact details." hint="No two client records share a phone number or an email." />
            )
          ) : (
            <div className="space-y-3">
              {sharedClusters.map((c) => <SharedContactGroup key={`${c.kind}-${c.gkey}`} kind={c.kind} gkey={c.gkey} members={c.members} />)}
            </div>
          )}
        </>
      )}

      {tab === "families" && (
        famClusters.length === 0 ? (
          q ? (
            <Clean title={`No duplicate family matches “${q}”.`} hint="Families are searched by name, in any word order." />
          ) : (
            <Clean title="No duplicate families found." hint="Your family groupings are clean on name." />
          )
        ) : (
          <>
            <div className="space-y-3">
              {famClusters.map((c) => (
                <FamilyDuplicateGroup
                  key={c.gkey}
                  gkey={c.gkey}
                  members={c.members.map((m) => ({ ...m, member_count: Number(m.member_count), family_aum: m.family_aum == null ? null : Number(m.family_aum) }))}
                />
              ))}
            </div>
            <p className="text-2xs text-muted-foreground">Merging families moves members and meetings to the family you keep; the empty duplicate is removed. It is audit-logged.</p>
          </>
        )
      )}
    </div>
  );
}

function Clean({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="card-surface p-12 text-center">
      <ShieldCheck className="size-10 mx-auto text-muted-foreground" aria-hidden />
      <div className="mt-3 font-medium">{title}</div>
      <p className="text-sm text-muted-foreground mt-1">{hint}</p>
    </div>
  );
}
