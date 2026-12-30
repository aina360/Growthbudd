import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Merge Clients — the de-duplication utility, in three tabs:
 *
 *   Suggested duplicates   groups the CRM found (PAN / name + date of birth) →
 *                          Compare & merge, or "Not duplicates"; plus the exact-PAN
 *                          auto-merge, the one thing the system may do alone
 *   Merge by search        search the main client and the client to merge →
 *                          the same Compare & merge, main client kept
 *   Merge history          every merge (filter: automatic only), each undoable
 *
 * Both merge entry points open ONE dialog (MergeCompareDialog): tick the
 * records, choose the primary, choose each field's value. Everything runs
 * through src/lib/investors/merge.ts, so a manual merge, an N-way merge and a
 * system merge move the same rows and are undone by the same un-merge. Merging
 * is restricted to owners / branch heads; other roles see the history
 * read-only. The old five ?tab= values still resolve (resolveMergeHubTab).
 */

import Link from "next/link";
import { sql } from "drizzle-orm";
import { GitMerge, HeartHandshake, Search, ShieldCheck, Copy } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { maskAmounts } from "@/lib/investors/amounts";
import { canMergeClients, MERGE_FORBIDDEN } from "@/lib/investors/merge-access";
import { investorScopeSql } from "@/lib/investors/access";
import { loadMergeCounts, loadMergedClients, type MergedClient } from "@/lib/investors/merged";
import { DUPLICATE_RULES, loadClientDuplicateClusters, type DuplicateCluster } from "@/lib/investors/duplicate-clusters";
import { UnmergeButton } from "@/components/investors/MergePicker";
import { MergeClientTool } from "@/components/investors/MergeClientTool";
import { AutoMergeButton } from "@/components/investors/AutoMergeButton";
import { DuplicateGroup } from "@/components/investors/DuplicateMerge";
import { MergeHubNav, MERGE_HUB_TABS, resolveMergeHubTab, type MergeHubTab } from "@/components/investors/MergeHubNav";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

const inr = (n: number) =>
  n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(2)} L` : `₹${Math.round(n).toLocaleString("en-IN")}`;

const fmtDate = (v: string | null) => {
  if (!v) return "—";
  const d = new Date(v);
  return isNaN(d.getTime()) ? "—" : formatDate(d);
};

export default async function MergeClientsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireSession();
  const sp = await searchParams;
  const { tab, systemOnly: systemFromOldLink } = resolveMergeHubTab(sp.tab);
  const systemOnly = systemFromOldLink || sp.by === "system";
  const q = (sp.q ?? "").trim();
  const canMerge = canMergeClients(session);

  const data = await withTenant(
    session.tenantId,
    async (tx) => {
      // Data scope: merges and suggestions only for clients in the viewer's
      // book (a merged record follows its surviving client). No client
      // capability at all → nothing.
      const scopeOn = async (alias: string) =>
        investorScopeSql(tx, session, alias).catch((e: any) => { if (e?.status === 403) return sql`FALSE`; throw e; });
      const survivorScope = await scopeOn("s");
      const counts = await loadMergeCounts(tx, survivorScope);
      // Only the active tab's list is loaded; the others contribute counts only.
      let rows: MergedClient[] = [];
      if (tab === "history") rows = await loadMergedClients(tx, { source: systemOnly ? "system" : "all", q, scope: survivorScope });
      const dupe = await loadClientDuplicateClusters(tx, session.tenantId, await scopeOn("i"));
      const clusters: DuplicateCluster[] = tab === "suggestions" ? dupe.clusters : [];
      return { counts, rows: maskAmounts(session, rows), clusters: maskAmounts(session, clusters), ruleCounts: dupe.ruleCounts, suggestionCount: dupe.clusters.length, panGroups: dupe.ruleCounts.PAN ?? 0 };
    },
    { userId: session.userId, branchId: session.branchId, roles: session.roles }
  );

  const navCounts: Partial<Record<MergeHubTab, number>> = {
    suggestions: data.suggestionCount,
    history: data.counts.all,
  };
  const active = MERGE_HUB_TABS.find((t) => t.key === tab)!;

  return (
    <div className="space-y-5 max-w-7xl">
      <PageHeaderCard
        title={<><GitMerge className="size-6 text-primary" /> Merge Clients</>}
        actions={<>
          <Link href="/dashboard/duplicates" className="btn-secondary text-xs inline-flex items-center gap-1.5">
            <Copy className="size-3.5" /> Find duplicates
          </Link>
          <Link href="/dashboard/duplicates?tab=families" className="btn-secondary text-xs inline-flex items-center gap-1.5">
            <HeartHandshake className="size-3.5" /> Duplicate families
          </Link>
        </>}
      />

      <MergeHubNav active={tab} counts={navCounts} />

        <div className="min-w-0 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <p className="text-xs text-muted-foreground max-w-2xl">{active.hint}</p>
            {tab === "history" && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="dash-seg" role="group" aria-label="Which merges">
                  <Link href={`/dashboard/merge-clients?tab=history${q ? `&q=${encodeURIComponent(q)}` : ""}`} aria-current={!systemOnly ? "page" : undefined}>
                    All ({data.counts.all})
                  </Link>
                  <Link href={`/dashboard/merge-clients?tab=history&by=system${q ? `&q=${encodeURIComponent(q)}` : ""}`} aria-current={systemOnly ? "page" : undefined}>
                    Done automatically ({data.counts.system})
                  </Link>
                </div>
                <form className="relative" action="/dashboard/merge-clients">
                  <input type="hidden" name="tab" value="history" />
                  {systemOnly && <input type="hidden" name="by" value="system" />}
                  <Search className="size-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <input name="q" defaultValue={q} placeholder="Name, PAN, email, mobile…" aria-label="Search merges" className="input-base h-8 text-xs pl-8 w-64" />
                </form>
              </div>
            )}
          </div>

          {tab === "merge" && (canMerge ? <MergeClientTool /> : <ReadOnlyNote />)}

          {tab === "suggestions" && (
            <>
              {canMerge && <AutoMergeButton panGroups={data.panGroups} />}
              {Object.keys(data.ruleCounts).length > 0 && (
                <div className="flex flex-wrap gap-2 text-xs">
                  {DUPLICATE_RULES.filter(([k]) => data.ruleCounts[k]).map(([k, label]) => (
                    <span key={k} className="chip bg-secondary">{label}: <strong className="ml-1">{data.ruleCounts[k]}</strong></span>
                  ))}
                </div>
              )}
              {data.clusters.length === 0 ? (
                <div className="card-surface p-12 text-center">
                  <ShieldCheck className="size-10 mx-auto text-muted-foreground" />
                  <div className="mt-3 font-medium">No duplicate suggestions</div>
                  <p className="text-sm text-muted-foreground mt-1">No two records share a PAN, or a name that nothing on the records tells apart.</p>
                </div>
              ) : canMerge ? (
                <div className="space-y-3">
                  {data.clusters.map((c) => (
                    <DuplicateGroup key={`${c.kind}-${c.gkey}`} kind={c.kind} gkey={c.gkey} members={c.members} />
                  ))}
                  <p className="text-2xs text-muted-foreground">
                    “Not duplicates” hides a group for good. A merge can be undone from Merge history.
                  </p>
                </div>
              ) : (
                <ReadOnlyNote />
              )}
            </>
          )}

          {tab === "history" && systemOnly && data.counts.system > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
              These {data.counts.system} merge{data.counts.system === 1 ? " was" : "s were"} done automatically on an exact-PAN match, with nobody
              reviewing the pair. Spot-check that each really is the same person — anything wrong can be undone here.
            </div>
          )}

          {tab === "history" && <MergedTable rows={data.rows} q={q} canMerge={canMerge} />}

          {!canMerge && tab === "history" && <ReadOnlyNote />}
        </div>
    </div>
  );
}

function ReadOnlyNote() {
  return (
    <p className="text-xs text-muted-foreground">
      Merging and separating clients needs the “Merge and unmerge clients” permission — this view is read-only for you.
    </p>
  );
}

function MergedTable({ rows, q, canMerge }: { rows: MergedClient[]; q: string; canMerge: boolean }) {
  const emptyTitle = q ? "No merges match that search." : "No clients have been merged yet.";
  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      {rows.length === 0 ? (
        <div className="p-12 text-center text-sm text-muted-foreground">
          <GitMerge className="size-8 mx-auto text-muted-foreground/40" />
          <div className="mt-2 font-medium">{emptyTitle}</div>
          {!q && (
            <p className="mt-1 text-xs">
              Start from{" "}
              <Link href="/dashboard/merge-clients" className="text-primary hover:underline">the suggested duplicates</Link>
              {" "}or{" "}
              <Link href="/dashboard/merge-clients?tab=merge" className="text-primary hover:underline">merge by search</Link>.
            </p>
          )}
        </div>
      ) : (
        <div className="table-scroll">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground border-b bg-secondary/30">
              <tr>
                <th className="text-left py-2.5 px-4 font-medium">Merged away</th>
                <th className="text-left py-2.5 px-4 font-medium">Into (kept record)</th>
                <th className="text-left py-2.5 px-4 font-medium">Why</th>
                <th className="text-left py-2.5 px-4 font-medium">By</th>
                <th className="text-right py-2.5 px-4 font-medium">Survivor AUM</th>
                <th className="text-right py-2.5 px-4 font-medium">When</th>
                <th className="relative text-right py-2.5 px-4 font-medium"><span className="sr-only">Undo</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.loserId} className="border-b last:border-0 hover:bg-secondary/30">
                  <td className="py-2.5 px-4">
                    <div className="font-medium">{r.loserName}</div>
                    <div className="text-2xs text-muted-foreground tabular-nums">
                      {[r.loserPan, r.loserPhone, r.loserEmail].filter(Boolean).join(" · ") || "no identifiers"}
                    </div>
                  </td>
                  <td className="py-2.5 px-4">
                    <Link href={`/dashboard/investors/${r.survivorId}`} className="font-medium hover:underline">{r.survivorName}</Link>
                    {r.survivorPan && <div className="text-2xs text-muted-foreground tabular-nums">{r.survivorPan}</div>}
                  </td>
                  <td className="py-2.5 px-4">
                    <span className={`chip text-2xs ${r.source === "manual" ? "bg-secondary text-foreground" : "bg-amber-50 text-amber-700"}`}>
                      {r.source === "manual" ? "Manual" : "System"}
                    </span>
                    {r.reason && <span className="ml-2 text-2xs text-muted-foreground">{r.reason}</span>}
                  </td>
                  <td className="py-2.5 px-4 text-xs text-muted-foreground">{r.mergedByName ?? (r.source === "manual" ? "—" : "System")}</td>
                  <td className="py-2.5 px-4 text-right tabular-nums">{r.survivorAum == null ? "—" : inr(r.survivorAum)}</td>
                  <td className="py-2.5 px-4 text-right text-xs text-muted-foreground whitespace-nowrap">{fmtDate(r.mergedAt)}</td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    {canMerge && r.mergeId ? (
                      <UnmergeButton mergeId={r.mergeId} reversible={r.reversible} label="Undo" />
                    ) : (
                      <span className="text-2xs text-muted-foreground" title="Merged before the merge log existed — nothing recorded what moved, so it cannot be separated automatically.">
                        —
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
