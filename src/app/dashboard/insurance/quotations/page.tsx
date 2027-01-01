/**
 * Quotations — what each client was offered and what they decided (flag
 * "insuranceRfq"): the client's side of the RFQs, and quotes entered without
 * one. A quotation opens on its opportunity, where it is sent and decided.
 */

import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarX, CheckCircle2, ClipboardList, FileCheck, FileSignature, LayoutGrid, List, Pencil, Send, Stamp, Timer } from "lucide-react";
import { withTenant } from "@/db/client";
import { can } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { requireInvestorView } from "@/lib/investors/access";
import { ISSUANCE_STEPS } from "@/lib/insurance/issuance/core";
import { issuanceEnabled } from "@/lib/insurance/issuance/service";
import { NATURES } from "@/lib/insurance/rfq/core";
import { LIST_MAX } from "@/lib/insurance/rfq/list";
import { loadQuotationRows } from "@/lib/insurance/rfq/quotations";
import { filterQuotations, QUOTATION_COLUMNS, quotationTiles, type QuotationFilters } from "@/lib/insurance/rfq/quotations-core";
import { istToday } from "@/lib/insurance/rfq/renewal-core";
import { rfqEnabled } from "@/lib/insurance/rfq/service";
import { QUOTATIONS_HREF as PAGE } from "@/lib/nav/short-menu";
import { canWorkOpportunities } from "@/lib/opportunities/access";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { EmptyState } from "@/components/common/EmptyState";
import { Kpi } from "@/components/dashboards/DashboardShared";
import { NewQuotation } from "@/components/insurance/rfq/NewQuotation";
import { QuotationBoard, QuotationTable } from "@/components/insurance/rfq/QuotationViews";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { buttonClass } from "@/components/ui/button-class";
import { formatCount } from "@/lib/format";

export const dynamic = "force-dynamic";
const SHOWN = 500;
const csv = (v?: string) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);

export default async function QuotationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  if (!(await rfqEnabled(session)) || !can(session.roles, "insurance.quotes.view", session.permissions)) notFound();
  requireInvestorView(session);
  const sp = await searchParams, today = istToday(), board = sp.view === "board", issuance = await issuanceEnabled(session);
  const filters: QuotationFilters = { q: sp.q, stage: csv(sp.stage), type: csv(sp.type), nature: csv(sp.nature), owner: csv(sp.owner), rm: csv(sp.rm), valid: sp.valid, closed: sp.closed, status: sp.status, waits: csv(sp.waits) };
  const all = await withTenant(session.tenantId, (tx) => loadQuotationRows(tx, session, issuance), { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles });
  const rows = filterQuotations(all, filters, today), t = quotationTiles(all, today);
  const canWork = canWorkOpportunities(session) && can(session.roles, "insurance.quotes.write", session.permissions);

  const href = (view: string | null) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (v && k !== "view") p.set(k, v);
    if (view) p.set("view", view);
    const s = p.toString();
    return `${PAGE}${s ? `?${s}` : ""}`;
  };
  const tile = (patch: Record<string, string>) => `${PAGE}?${new URLSearchParams({ ...(board ? { view: "board" } : {}), ...patch })}`;
  const owners = [...new Map(all.filter((r) => r.ownerId && r.ownerName).map((r) => [r.ownerId!, r.ownerName!])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const rms = [...new Map(all.filter((r) => r.rmId && r.rmName).map((r) => [r.rmId!, r.rmName!])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const types = [...new Set(all.map((r) => r.policy))].sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v }));
  const showsClosed = filters.closed === "month" || filters.stage?.some((s) => s === "won" || s === "lost");

  return (
    <div className="space-y-5">
      <PageHeaderCard title={<><FileSignature className="size-6 text-muted-foreground" aria-hidden /> Quotations</>} breadcrumb={[{ label: "Insurance", href: "/dashboard/insurance" }, { label: "Quotations" }]} actions={<>
        {issuance && <Link href="/dashboard/insurance/client-forms" className={buttonClass()}><ClipboardList className="size-4" aria-hidden /> Client forms</Link>}
        {session.roles.includes("owner") && <Link href="/dashboard/insurance/letterhead" className={buttonClass()}><Stamp className="size-4" aria-hidden /> PDF letterhead</Link>}
        {canWork && <NewQuotation />}
      </>} />
      {all.length === 0 ? (
        <EmptyState icon={FileSignature} title="No quotations yet" description="A quotation appears here as soon as an insurer's premium is entered." />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
            <Kpi icon={Pencil} label="Not sent" value={formatCount(t.draft)} href={tile({ stage: "draft" })} />
            <Kpi icon={Send} accent="violet" label="With client" value={formatCount(t.client)} href={tile({ stage: "client" })} />
            <Kpi icon={Timer} accent="amber" label="Ends in 3 days" value={formatCount(t.soon)} href={tile({ valid: "soon" })} />
            <Kpi icon={CalendarX} accent="amber" label="Expired" value={formatCount(t.expired)} href={tile({ stage: "expired" })} />
            <Kpi icon={CheckCircle2} accent="emerald" label="Client approved" value={formatCount(t.approved)} href={tile({ stage: "approved" })} />
            <Kpi icon={FileCheck} accent="emerald" label="Policies issued this month" value={formatCount(t.wonThisMonth)} sub={t.wonShare == null ? undefined : `${t.wonShare}% of those decided`} href={tile({ closed: "month", stage: "won" })} />
          </div>
          <div className="card-surface relative z-30 p-2.5">
            <CompactFilterBar
              bare
              totalCount={rows.length}
              searchPlaceholder="Search client, quotation or RFQ no., policy no. or insurer…"
              filters={[
                { type: "select", key: "status", label: "Open or closed", allLabel: "Open", options: [{ value: "won", label: "Policy issued" }, { value: "lost", label: "Not taken" }, { value: "all", label: "All" }] },
                { type: "multi", key: "stage", label: "Status", options: QUOTATION_COLUMNS.map((c) => ({ value: c.key, label: c.label })) },
                ...(issuance ? [{ type: "multi" as const, key: "waits", label: "Policy waits at", options: ISSUANCE_STEPS.map(([value, label]) => ({ value, label })) }] : []),
                { type: "select", key: "valid", label: "Valid until", allLabel: "Any", options: [{ value: "soon", label: "In the next 3 days" }] },
                { type: "select", key: "closed", label: "Closed", allLabel: "Any time", options: [{ value: "month", label: "This month" }] },
                { type: "multi", key: "type", label: "Policy type", options: types },
                { type: "multi", key: "nature", label: "New or renewal", options: NATURES.map(([value, label]) => ({ value, label })) },
                ...(rms.length ? [{ type: "multi" as const, key: "rm", label: "RM", options: rms.map(([value, label]) => ({ value, label })) }] : []),
                ...(owners.length ? [{ type: "multi" as const, key: "owner", label: "Owner", options: owners.map(([value, label]) => ({ value, label })) }] : []),
              ]}
              rightSlot={
                <nav className="dash-seg" aria-label="View">
                  <Link href={href(null)} aria-current={board ? undefined : "page"}><List className="size-3.5" aria-hidden /> List</Link>
                  <Link href={href("board")} aria-current={board ? "page" : undefined}><LayoutGrid className="size-3.5" aria-hidden /> Board</Link>
                </nav>
              }
            />
          </div>
          {board
            ? <QuotationBoard rows={rows.slice(0, SHOWN)} today={today} status={sp.status ?? (showsClosed ? "all" : undefined)} />
            : <section className="card-surface p-2 sm:p-3"><QuotationTable rows={rows.slice(0, SHOWN)} today={today} /></section>}
          {rows.length > SHOWN || all.length >= LIST_MAX ? <p className="text-xs text-muted-foreground">Showing the first {SHOWN}. Narrow the filters to see the rest.</p> : null}
        </>
      )}
    </div>
  );
}
