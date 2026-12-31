/**
 * RFQs — every request for quotation the viewer can see (flag "insuranceRfq"):
 * what is waiting on an insurer, what is due to a client, and how each insurer
 * answers. A request opens on its opportunity, where the quotes are worked.
 */

import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, FileQuestion, Hourglass, Inbox, LayoutGrid, List, Send, Timer } from "lucide-react";
import { withTenant } from "@/db/client";
import { can } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { requireInvestorView } from "@/lib/investors/access";
import { NATURES, typeLabel } from "@/lib/insurance/rfq/core";
import { PRIORITIES } from "@/lib/insurance/rfq/form";
import { LIST_MAX, loadRfqRows } from "@/lib/insurance/rfq/list";
import { COLUMNS, filterRows, insurerRows, tilesOf, type RfqFilters } from "@/lib/insurance/rfq/list-core";
import { istToday } from "@/lib/insurance/rfq/renewal-core";
import { rfqEnabled } from "@/lib/insurance/rfq/service";
import { canWorkOpportunities } from "@/lib/opportunities/access";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { EmptyState } from "@/components/common/EmptyState";
import { Kpi } from "@/components/dashboards/DashboardShared";
import { RfqPageActions } from "@/components/insurance/rfq/RfqPageActions";
import { InsurerTable, RfqBoard, RfqTable } from "@/components/insurance/rfq/RfqViews";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { formatCount } from "@/lib/format";

export const dynamic = "force-dynamic";
const PAGE = "/dashboard/insurance/rfq";
const SHOWN = 500;
const csv = (v?: string) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);

export default async function RfqPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  if (!(await rfqEnabled(session)) || !can(session.roles, "insurance.quotes.view", session.permissions)) notFound();
  requireInvestorView(session);
  const sp = await searchParams, today = istToday();
  const view = sp.view === "board" || sp.view === "insurers" ? sp.view : "list";
  const filters: RfqFilters = { q: sp.q, stage: csv(sp.stage), type: csv(sp.type), nature: csv(sp.nature), priority: csv(sp.priority), owner: csv(sp.owner), due: sp.due, status: sp.status };
  const all = await withTenant(session.tenantId, (tx) => loadRfqRows(tx, session), { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles });
  // An insurer's record is over everything it was asked, unless a status is picked.
  const rows = filterRows(all, view === "insurers" ? { ...filters, status: sp.status ?? "all" } : filters, today);
  const insurers = view === "insurers" ? insurerRows(rows) : [];
  const t = tilesOf(all, today);
  const canWork = canWorkOpportunities(session) && can(session.roles, "insurance.quotes.write", session.permissions);

  const href = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (v) p.set(k, v);
    for (const [k, v] of Object.entries(patch)) (v ? p.set(k, v) : p.delete(k));
    const s = p.toString();
    return `${PAGE}${s ? `?${s}` : ""}`;
  };
  const tile = (patch: Record<string, string>) => `${PAGE}?${new URLSearchParams({ ...(view === "board" ? { view } : {}), ...patch })}`;
  const owners = [...new Map(all.filter((r) => r.ownerId && r.ownerName).map((r) => [r.ownerId!, r.ownerName!])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const types = [...new Set(all.map((r) => r.policyType))].map((v) => ({ value: v, label: typeLabel(v) })).sort((a, b) => a.label.localeCompare(b.label));

  return (
    <div className="space-y-5">
      <PageHeaderCard title={<><FileQuestion className="size-6 text-muted-foreground" aria-hidden /> RFQs</>} breadcrumb={[{ label: "Insurance", href: "/dashboard/insurance" }, { label: "RFQs" }]} actions={<RfqPageActions canWork={canWork} isOwner={session.roles.includes("owner")} due={{ count: t.overdue + t.today, href: tile({ due: "now" }) }} />} />
      {all.length === 0 ? (
        <EmptyState icon={FileQuestion} title="No RFQs yet" description="Raise one here, or from a policy that is about to expire." />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <Kpi icon={FileQuestion} label="Open RFQs" value={formatCount(t.open)} href={tile({})} />
            <Kpi icon={Hourglass} accent="amber" label="Awaiting quotes" value={formatCount(t.sent)} href={tile({ stage: "sent" })} />
            <Kpi icon={Inbox} accent="violet" label="Quotes received" value={formatCount(t.replies)} href={tile({ stage: "replies" })} />
            <Kpi icon={Send} accent="emerald" label="Quoted" value={formatCount(t.shared)} sub="Ready for the client" href={tile({ stage: "shared" })} />
            <Kpi icon={CheckCircle2} label="Awaiting policy" value={formatCount(t.policy)} sub="Not issued yet" href={tile({ stage: "policy" })} />
          </div>
          <div className="card-surface relative z-30 p-2.5">
            <CompactFilterBar
              bare
              totalCount={view === "insurers" ? insurers.length : rows.length}
              searchPlaceholder="Search client, RFQ no., vehicle, policy no. or insurer…"
              filters={[
                { type: "select", key: "status", label: "Open or closed", allLabel: view === "insurers" ? "All" : "Open", options: [{ value: "won", label: "Won" }, { value: "lost", label: "Lost" }, ...(view === "insurers" ? [] : [{ value: "all", label: "All" }])] },
                { type: "multi", key: "stage", label: "Status", options: COLUMNS.map((c) => ({ value: c.key, label: c.label })) },
                { type: "select", key: "due", label: "Due to client", allLabel: "Any", options: [{ value: "now", label: "Overdue or today" }, { value: "overdue", label: "Overdue" }, { value: "today", label: "Today" }, { value: "week", label: "In the next 7 days" }] },
                { type: "multi", key: "type", label: "Policy type", options: types },
                { type: "multi", key: "nature", label: "Policy nature", options: NATURES.map(([value, label]) => ({ value, label })) },
                { type: "multi", key: "priority", label: "Priority", options: PRIORITIES.map(([value, label]) => ({ value, label })) },
                ...(owners.length ? [{ type: "multi" as const, key: "owner", label: "Owner", options: owners.map(([value, label]) => ({ value, label })) }] : []),
              ]}
              rightSlot={
                <nav className="dash-seg" aria-label="View">
                  <Link href={href({ view: null })} aria-current={view === "list" ? "page" : undefined}><List className="size-3.5" aria-hidden /> List</Link>
                  <Link href={href({ view: "board" })} aria-current={view === "board" ? "page" : undefined}><LayoutGrid className="size-3.5" aria-hidden /> Kanban</Link>
                  <Link href={href({ view: "insurers" })} aria-current={view === "insurers" ? "page" : undefined}><Timer className="size-3.5" aria-hidden /> Insurers</Link>
                </nav>
              }
            />
          </div>
          {view === "board"
            ? <RfqBoard canWork={canWork} rows={rows.slice(0, SHOWN)} today={today} status={sp.status ?? (filters.stage?.some((s) => s === "won" || s === "lost") ? "all" : undefined)} />
            : <section className="card-surface p-2 sm:p-3">{view === "insurers" ? <InsurerTable rows={insurers} /> : <RfqTable canWork={canWork} rows={rows.slice(0, SHOWN)} today={today} />}</section>}
          {(rows.length > SHOWN && view !== "insurers") || all.length >= LIST_MAX ? <p className="text-xs text-muted-foreground">Showing the first {SHOWN}. Narrow the filters to see the rest.</p> : null}
        </>
      )}
    </div>
  );
}
