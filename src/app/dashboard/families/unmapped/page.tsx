import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Unmapped clients — the Family Mapping work queue.
 *
 * Family mapping is only as useful as its coverage, and coverage was invisible:
 * there was no way to ask "who is NOT in a household yet?", so the answer went
 * unnoticed — 9,434 of 10,341 clients at the largest firm on this platform, and
 * 2,058 of 3,023 at VSN. This page is that list, with the two ways to clear a
 * row (start a household, or join an existing one) on the row itself.
 *
 * Reuses the shared investor filter builder, so search, RM scope and the
 * per-tenant data-visibility switch behave exactly as they do on Clients.
 * Tick clients to Delete several at once (to the Trash; see UnmappedClientsTable).
 */

import Link from "next/link";
import { and, desc, sql } from "drizzle-orm";
import { HeartHandshake, Users2 } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { seesAmounts } from "@/lib/auth/money-access";
import { can, requireAny } from "@/lib/auth/rbac";
import { investors, users } from "@/db/schema";
import { buildInvestorWhere } from "@/lib/investors/list-filters";
import { investorScopeCondition, investorScopeSql } from "@/lib/investors/access";
import { aliveClient } from "@/lib/metrics/scope";
import { buttonClass } from "@/components/ui/button-class";
import { InlineEmpty } from "@/components/common/EmptyState";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { Pager } from "@/components/common/Pager";
import { rowsPerPage } from "@/lib/list-rows/server";
import { UnmappedClientsTable } from "@/components/families/UnmappedClientsTable";
import { canMapFamilies } from "@/lib/families/access";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { ADVANCED_FILTER_PARAM, decodeAdvancedFilter } from "@/lib/filter/url-ast";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";

export const dynamic = "force-dynamic";

const DEFAULT_ROWS = 25;

export default async function UnmappedClientsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const session = await requireSession();
  const PAGE_SIZE = await rowsPerPage("unmapped-clients", DEFAULT_ROWS);
  requireAny(
    session.roles,
    ["family.view", "family.map.view", "investor.view.all", "investor.view.assigned"],
    session.permissions
  );

  const canMap = canMapFamilies(session, "create");
  // Bulk delete uses /api/investors/bulk, which needs both of these.
  const canDelete =
    can(session.roles, "investor.delete", session.permissions) && can(session.roles, "investor.edit.all", session.permissions);
  const page = Math.max(1, parseInt(sp.page ?? "1", 10) || 1);
  // The "Advanced filter" popover — buildInvestorWhere applies it (af).
  const advancedFilter = decodeAdvancedFilter(sp[ADVANCED_FILTER_PARAM]);

  const { rows, total, mappedCount, advancedOptions } = await withTenant(
    session.tenantId,
    async (tx) => {
      const scope = await investorScopeCondition(tx, session);
      // `unmapped` is a quick-filter on the shared builder, so this page can't
      // drift from how Clients filters and searches.
      // Live clients only (alive=1): a closed or merged-away record is not
      // waiting to be mapped.
      const filters = buildInvestorWhere({ ...sp, unmapped: "1", alive: "1" }, session.userId);
      const where = scope ? and(filters, scope) : filters;
      // Pick-lists over the viewer's unmapped live clients (not the current filters).
      const advancedOptions = await loadAdvancedFilterOptions(
        tx, "investor", "investors",
        sql`investors.tenant_id = ${session.tenantId}::uuid AND investors.deleted_at IS NULL AND investors.merged_into_id IS NULL AND investors.family_id IS NULL${scope ? sql` AND ${scope}` : sql``}`,
      );

      const r = await tx
        .select({
          id: investors.id,
          name: investors.name,
          pan: investors.pan,
          phone: investors.phone,
          aum: investors.aum,
          segmentTag: investors.segmentTag,
          rmName: users.name,
        })
        .from(investors)
        .leftJoin(users, sql`${users.id} = ${investors.rmId}`)
        .where(where)
        .orderBy(desc(investors.aum))
        .limit(PAGE_SIZE)
        .offset((page - 1) * PAGE_SIZE);

      const c = await tx
        .select({ c: sql<number>`count(*)::int` })
        .from(investors)
        .where(where);

      // How many ARE mapped — the coverage number that makes the queue mean
      // something. Same base as the queue: live clients this person can see
      // (it used to count the whole firm, closed accounts included, against a
      // queue scoped to the viewer).
      const mineScope = await investorScopeSql(tx, session, "i");
      const m = await tx.execute(sql`
        SELECT COUNT(*)::int AS c FROM investors i
         WHERE i.tenant_id = ${session.tenantId}::uuid
           AND ${aliveClient("i")} AND i.family_id IS NOT NULL AND ${mineScope}
      `);

      return {
        rows: r,
        total: Number(c[0]?.c ?? 0),
        mappedCount: Number((m.rows[0] as { c?: number } | undefined)?.c ?? 0),
        advancedOptions,
      };
    },
    { userId: session.userId, branchId: session.branchId, roles: session.roles }
  );

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const coverage = total + mappedCount > 0
    ? Math.round((mappedCount / (total + mappedCount)) * 100)
    : 0;

  return (
    <div className="space-y-4">
      <PageHeaderCard
        breadcrumb={[{ label: "Families", href: "/dashboard/families" }, { label: "Unmapped clients" }]}
        title={<>Unmapped clients</>}
        actions={
          <Link href="/dashboard/families" className={buttonClass("secondary", "md", "shrink-0")}>
            <HeartHandshake className="size-4" /> Family mapping
          </Link>
        }
      />

      <div className="grid grid-cols-3 gap-3">
        <Kpi label="Unmapped" value={total.toLocaleString("en-IN")} />
        <Kpi label="Mapped into households" value={mappedCount.toLocaleString("en-IN")} />
        <Kpi label="Coverage" value={`${coverage}%`} />
      </div>

      <CompactFilterBar
        searchKey="q"
        searchPlaceholder="Search name, PAN or phone…"
        totalCount={total}
        filters={[
          {
            type: "flags",
            label: "Quick filters",
            options: [
              { key: "mine", label: "My clients" },
              { key: "hni", label: "HNI only" },
              { key: "tier_a", label: "Service tier A" },
            ],
          },
        ]}
        rightSlot={<AdvancedFilterButton subject="investor" fieldOptions={advancedOptions} />}
      />

      <div className="border rounded-lg bg-card overflow-hidden">
        {rows.length === 0 ? (
          <InlineEmpty
            icon={Users2}
            message={sp.q || advancedFilter ? "No unmapped client matches these filters." : "Every client is mapped to a household."}
          />
        ) : (
          <UnmappedClientsTable
            rows={rows.map((r) => ({ ...r, aum: seesAmounts(session) ? String(r.aum ?? 0) : null }))}
            canMap={canMap}
            canDelete={canDelete}
          />
        )}
        {total > 0 && (
          <Pager page={page} totalPages={totalPages} total={total} pageSize={PAGE_SIZE} rows={{ list: "unmapped-clients", fallback: DEFAULT_ROWS }} />
        )}
      </div>
    </div>
  );
}

// Neutral: a count of unmapped clients is work to do, not a warning, and
// coverage is not "good" at an arbitrary 60%.
function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="card-surface p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}
