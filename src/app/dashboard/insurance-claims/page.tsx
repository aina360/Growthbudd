import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ClientFilterNote, clientFilterId } from "@/components/investors/ClientFilterNote";
import { ExportButton } from "@/components/export/ExportButton";
import Link from "next/link";
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { BookOpen, FileText, Plus, Upload, IndianRupee, CheckCircle2, XCircle, Clock } from "lucide-react";
import { withTenant } from "@/db/client";
import { insuranceClaims, investors, insurancePolicies, users, CLAIM_STATUSES, CLAIM_MODES } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can, require as requireCap } from "@/lib/auth/rbac";
import { claimClientScopeSql } from "@/lib/insurance/register-access";
import { formatINR } from "@/lib/utils";
import { claimTatDays, claimAgeDays, OPEN_CLAIM_STATUSES } from "@/lib/insurance/claim-status";
import { Pager } from "@/components/common/Pager";
import { rowsPerPage } from "@/lib/list-rows/server";
import { Avatar } from "@/components/ui/Avatar";
import { ModuleTabs } from "@/components/common/ModuleTabs";
import { insuranceTabs, parseSegment, segmentTitle, withSegment } from "@/lib/insurance/segment";
import { claimSegmentSql } from "@/lib/insurance/segment-sql";
import { claimLineKeySql, claimLineSql, lineChips, parseLine } from "@/lib/insurance/line-filter";
import { StatusChips } from "@/components/common/StatusChips";
import { loadTenantLicense } from "@/lib/auth/license";
import { INSURANCE_DESK_FLAG } from "@/lib/auth/insurance-desk";
import { CLAIM_OPEN } from "@/lib/insurance/book";
import { clientRecordWhere } from "@/lib/metrics";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { ADVANCED_FILTER_PARAM, decodeAdvancedFilter } from "@/lib/filter/url-ast";
import { astExistsCondition } from "@/lib/filter/embed";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";
import { claimClosedOnSql } from "@/lib/insurance/book";
import { claimProcessEnabled, clocksOf, parseQueue, QUEUES, queueSql } from "@/lib/insurance/claim-process/service";
import { claimOwners } from "@/lib/insurance/claim-process/bulk";
import { setsOwner } from "@/lib/insurance/policy-care/service";
import { canDeleteRecords } from "@/lib/auth/record-delete";
import { ClaimSelection, Tick, TickAll } from "@/components/insurance/policy-care/BulkOwner";
import { ReplyDue } from "@/components/insurance/claims/ReplyDue";
import { staffLine } from "@/lib/insurance/staff-line";

export const dynamic = "force-dynamic";

const STATUS_META: Record<string, { label: string; tone: string }> = {
  empty: { label: "Empty", tone: "bg-secondary text-muted-foreground" },
  claim_intimated: { label: "Claim Intimated", tone: "bg-amber-50 text-amber-700" },
  file_awaited: { label: "File Awaited", tone: "bg-brand-cyan-light/50 text-brand-cyan-deep" },
  file_received: { label: "File Received", tone: "bg-cyan-50 text-cyan-700" },
  add_info_awaited: { label: "Add Info Awaited", tone: "bg-brand-cyan-light/50 text-brand-cyan-deep" },
  query: { label: "Query", tone: "bg-violet-50 text-violet-700" },
  query_replied: { label: "Query Replied", tone: "bg-indigo-50 text-indigo-700" },
  under_process: { label: "Under Process", tone: "bg-blue-50 text-blue-700" },
  settled_fully: { label: "Settled Fully", tone: "bg-emerald-50 text-emerald-700" },
  settled_partially: { label: "Settled Partially", tone: "bg-emerald-50 text-emerald-700" },
  rejected: { label: "Rejected", tone: "bg-rose-50 text-rose-700" },
  withdrawn: { label: "Withdrawn", tone: "bg-secondary text-muted-foreground" },
};
const OPEN_STATUSES = ["claim_intimated", "file_awaited", "file_received", "add_info_awaited", "query", "query_replied", "under_process"];
const TYPE_LABEL: Record<string, string> = { main_claim: "Main Claim", supplementary: "Supplementary", pre_authorization: "Pre-Auth", rider: "Rider", other: "Other" };
const DEFAULT_ROWS = 50;

export default async function ClaimsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  const PAGE_SIZE = await rowsPerPage("claims", DEFAULT_ROWS);
  requireCap(session.roles, "insurance.claims.view", session.permissions);
  const sp = await searchParams;
  const status = sp.status && (CLAIM_STATUSES as readonly string[]).includes(sp.status) ? sp.status : "";
  // A dashboard figure over several statuses: a comma list, or "open" for every open one.
  const statusSet = !status && sp.status
    ? (sp.status === "open" ? [...OPEN_CLAIM_STATUSES] : sp.status.split(",").filter((s) => (CLAIM_STATUSES as readonly string[]).includes(s))) as string[]
    : [];
  // Claim-MODE filter (cashless / reimbursement / grievance) — a separate axis
  // from the status pipeline. Only one of status/mode is active at a time.
  const mode = sp.mode && (CLAIM_MODES as readonly string[]).includes(sp.mode) ? sp.mode : "";
  const q = (sp.q ?? "").trim();
  // Life or General (by the linked policy's type; no linked policy is General).
  const segment = parseSegment(sp.segment);
  const own = staffLine(session), line = own ? null : parseLine(sp.line);
  const lineChipsOn = !own && segment !== "life" && (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[INSURANCE_DESK_FLAG] === true;
  // Whose turn it is on each claim (insuranceClaimProcess).
  const processOn = await claimProcessEnabled(session);
  const mayWrite = processOn && can(session.roles, "insurance.claims.write", session.permissions);
  const ticks = mayWrite && (setsOwner(session) || canDeleteRecords(session));
  const queue = processOn ? parseQueue(sp.queue) : null;
  const af = sp[ADVANCED_FILTER_PARAM] ?? "";
  const advancedFilter = decodeAdvancedFilter(af);
  const page = Math.max(1, parseInt(sp.page ?? "1", 10) || 1);
  // open_over=N — the dashboard's "insurance claims open over N days": open
  // claims (CLAIM_OPEN) intimated — else created — more than N days before
  // today in India (lib/metrics/attention.ts getClaimsOpenOver, its exact SQL).
  const openOverRaw = sp.open_over ? Number(sp.open_over) : NaN;
  const openOver = Number.isInteger(openOverRaw) && openOverRaw >= 0 && openOverRaw <= 3650 ? openOverRaw : null;
  // rm / branch — the dashboard's claim counts follow the CLIENT when narrowed
  // to an RM or a branch (lib/metrics clientRecordWhere on the claimant).
  const rmFilter = (sp.rm ?? "").split(",").filter(Boolean);
  const branchFilter = (sp.branch ?? "").split(",").filter(Boolean);

  const data = await withTenant(session.tenantId, async (tx) => {
    // Explicit tenant: a superuser connection bypasses RLS.
    // Only claims whose client is in the viewer's scope (firm switch /
    // customised "assigned only" / branch) — the list, its count and the chips.
    const scope = await claimClientScopeSql(tx, session, "insurance_claims");
    const bareClientScope = await claimClientScopeSql(tx, session, "insurance_claims");
    // The chips and headline figures cover the same side as the list.
    const bothLines = sql`${bareClientScope} AND ${claimSegmentSql(sql`insurance_claims.policy_id`, session.tenantId, segment)}`;
    const bareScope = sql`${bothLines} AND ${claimLineSql("insurance_claims", session.tenantId, line)}`;
    const conds: any[] = [eq(insuranceClaims.tenantId, session.tenantId), scope,
      claimSegmentSql(sql`${insuranceClaims.policyId}`, session.tenantId, segment),
      claimLineSql("insurance_claims", session.tenantId, line)];
    // status — one value, any CLAIM_STATUSES key ("empty" included): the
    // dashboard's Claims card links each of its status rows here.
    if (mode) conds.push(eq(insuranceClaims.claimMode, mode as any));
    else if (status) conds.push(eq(insuranceClaims.claimStatus, status as any));
    else if (statusSet.length) conds.push(inArray(insuranceClaims.claimStatus, statusSet as Array<typeof insuranceClaims.$inferSelect.claimStatus>));
    if (queue) conds.push(queueSql(queue, session.tenantId));
    if (openOver != null) {
      conds.push(sql`COALESCE(${insuranceClaims.claimStatus}, 'empty') IN (${sql.join(CLAIM_OPEN.map((s) => sql`${s}`), sql`, `)})
        AND COALESCE(${insuranceClaims.intimationDate}, (${insuranceClaims.createdAt} AT TIME ZONE 'Asia/Kolkata')::date) < (now() AT TIME ZONE 'Asia/Kolkata')::date - ${openOver}::int`);
    }
    // Dashboard links: logged (intimated, else recorded) and closed between two
    // days, and "who" — the handler or the client's RM.
    const day = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(sp[k] ?? "") ? sp[k]! : null);
    const opened = sql`COALESCE(insurance_claims.intimation_date, (insurance_claims.created_at AT TIME ZONE 'Asia/Kolkata')::date)`;
    if (day("logged_from")) conds.push(sql`${opened} >= ${day("logged_from")}::date`);
    if (day("logged_to")) conds.push(sql`${opened} <= ${day("logged_to")}::date`);
    if (day("closed_from") || day("closed_to")) {
      const closed = claimClosedOnSql("insurance_claims", session.tenantId);
      if (day("closed_from")) conds.push(sql`${closed} >= ${day("closed_from")}::date`);
      if (day("closed_to")) conds.push(sql`${closed} <= ${day("closed_to")}::date`);
    }
    if (/^[0-9a-f-]{36}$/i.test(sp.who ?? "")) {
      conds.push(sql`(insurance_claims.rm_id = ${sp.who}::uuid OR insurance_claims.investor_id IN
        (SELECT id FROM investors WHERE tenant_id = ${session.tenantId}::uuid AND rm_id = ${sp.who}::uuid))`);
    }
    if (rmFilter.length || branchFilter.length) {
      conds.push(sql`${insuranceClaims.investorId} IN (SELECT i.id FROM investors i
        WHERE ${clientRecordWhere({ tenantId: session.tenantId, rmIds: rmFilter, branchIds: branchFilter }, "i")})`);
    }
    // One client's claims (the client page's Related List links here). Only narrows.
    if (sp.investor && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sp.investor)) conds.push(eq(insuranceClaims.investorId, sp.investor));
    if (q) conds.push(or(ilike(insuranceClaims.proposerName, `%${q}%`), ilike(insuranceClaims.policyNumber, `%${q}%`), ilike(insuranceClaims.insurer, `%${q}%`),
      ...(processOn ? ["claimNo", "intimationNo", "claimTitle", "vehicleNo", "patientName"].map((k) => sql`insurance_claims.details->>${k} ILIKE ${`%${q}%`}`) : []))!);
    if (advancedFilter) conds.push(astExistsCondition(advancedFilter, "claim", insuranceClaims.id));
    const where = conds.length ? and(...conds) : undefined;

    const rows = await tx
      .select({ c: insuranceClaims, investorName: investors.name, investorId: investors.id, investorAvatarUrl: investors.avatarUrl, planName: insurancePolicies.planName, rmName: users.name })
      .from(insuranceClaims)
      .leftJoin(investors, eq(investors.id, insuranceClaims.investorId))
      .leftJoin(insurancePolicies, eq(insurancePolicies.id, insuranceClaims.policyId))
      .leftJoin(users, eq(users.id, insuranceClaims.rmId))
      .where(where as any)
      // A tie-breaker: claims imported together share one updated_at, and without
      // it Postgres may return them in a different order on each page — some
      // claims then appear twice and others never (2026-12-02).
      .orderBy(desc(insuranceClaims.updatedAt), sql`${insuranceClaims.intimationDate} DESC NULLS LAST`, desc(insuranceClaims.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);

    const cnt = await tx.select({ c: sql<number>`count(*)::int` }).from(insuranceClaims).where(where as any);

    const byStatus = await tx.execute(sql`SELECT claim_status, count(*)::int AS c FROM insurance_claims WHERE ${bareScope} GROUP BY claim_status`);
    const statusCounts: Record<string, number> = {};
    for (const r of byStatus.rows as any[]) statusCounts[r.claim_status] = Number(r.c);

    const byMode = await tx.execute(sql`SELECT claim_mode, count(*)::int AS c FROM insurance_claims WHERE claim_mode IS NOT NULL AND ${bareScope} GROUP BY claim_mode`);
    const modeCounts: Record<string, number> = {};
    for (const r of byMode.rows as any[]) modeCounts[r.claim_mode] = Number(r.c);

    const byLine = !lineChipsOn ? [] : (await tx.execute(sql`
      SELECT ${claimLineKeySql("insurance_claims", session.tenantId)} AS line, count(*)::int AS c
        FROM insurance_claims WHERE insurance_claims.tenant_id = ${session.tenantId}::uuid AND ${bothLines} GROUP BY 1
    `)).rows as Array<{ line: string | null; c: number }>;

    const clocks = processOn ? await clocksOf(tx, session.tenantId, rows.map((r) => r.c.id)) : null;
    const byQueue = !processOn ? null : (await tx.execute(sql`
      SELECT ${sql.join(QUEUES.map(([k]) => sql`count(*) FILTER (WHERE ${queueSql(k, session.tenantId)})::int AS ${sql.raw(k)}`), sql`, `)}
        FROM insurance_claims WHERE ${bareScope}
    `)).rows[0] as Record<string, number>;

    const stats = await tx.execute(sql`
      SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE claim_status IN ('claim_intimated','file_awaited','file_received','add_info_awaited','query','query_replied','under_process'))::int AS open,
        count(*) FILTER (WHERE claim_status IN ('settled_fully','settled_partially'))::int AS settled,
        count(*) FILTER (WHERE claim_status = 'rejected')::int AS rejected,
        COALESCE(SUM(settled_amount::numeric),0) AS settled_amount
      FROM insurance_claims
      WHERE ${bareScope}
    `);
    const owners = ticks && setsOwner(session) ? await claimOwners(tx, session.tenantId) : [];
    const advancedOptions = await loadAdvancedFilterOptions(
      tx, "claim", "insurance_claims", sql`insurance_claims.tenant_id = ${session.tenantId}::uuid AND ${bareScope}`,
    );
    return { rows, filteredTotal: Number(cnt[0]?.c ?? 0), statusCounts, modeCounts, byLine, clocks, byQueue, s: stats.rows[0] as any, advancedOptions, owners };
  });

  const statusTabs = [{ key: "", label: "All", count: Number(data.s.total ?? 0) }, ...CLAIM_STATUSES.map((k) => ({ key: k, label: STATUS_META[k].label, count: data.statusCounts[k] ?? 0 }))];
  const modeTabs = [
    { key: "reimbursement", label: "Reimbursement", count: data.modeCounts.reimbursement ?? 0 },
    { key: "grievance", label: "Grievance", count: data.modeCounts.grievance ?? 0 },
  ];
  const qp = (next: Record<string, string>) => {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    if (segment) u.set("segment", segment);
    if (line) u.set("line", line);
    if (queue) u.set("queue", queue);
    if (af) u.set(ADVANCED_FILTER_PARAM, af);
    Object.entries(next).forEach(([k, v]) => (v ? u.set(k, v) : u.delete(k)));
    const s = u.toString();
    return s ? `?${s}` : "";
  };

  return (
    <div className="space-y-5 max-w-7xl">
      <PageHeaderCard title={<><FileText className="size-6 text-muted-foreground" /> {segmentTitle(segment, "Claims", "Insurance Claims")}</>} actions={<><div className="flex items-center gap-2 flex-wrap">
          <ExportButton module="insurance-claims" params={segment ? { segment } : undefined} />
          {processOn && <Link href="/dashboard/insurance-claims/guide" className="btn-secondary"><BookOpen className="size-4" /> Claim guide</Link>}
          {mayWrite && <Link href={withSegment("/dashboard/insurance-claims/import", segment)} className="btn-secondary"><Upload className="size-4" /> Import</Link>}
          <Link href={withSegment("/dashboard/insurance-claims/scorecard", segment)} className="btn-secondary"><Clock className="size-4" /> Settlement scorecard</Link>
          <Link href={withSegment("/dashboard/insurance-claims/new", segment)} className="btn-primary"><Plus className="size-4" /> New claim</Link>
        </div></>} />
      {clientFilterId(sp.investor) && <ClientFilterNote session={session} investorId={clientFilterId(sp.investor)} what="claims" clearHref="/dashboard/insurance-claims" />}

      <ModuleTabs tabs={insuranceTabs(segment)} />

      {/* Status pipeline + claim-mode filters — one uniform set of chips on a
          single row that scrolls horizontally with a HIDDEN scrollbar. */}
      <div className="card-surface p-2 overflow-x-auto scrollbar-none">
        <div className="flex gap-1.5 min-w-max">
          {[
            ...statusTabs.map((t) => ({ ...t, href: qp({ status: t.key, mode: "", page: "" }), active: !mode && status === t.key })),
            ...modeTabs.map((t) => ({ ...t, href: qp({ mode: t.key, status: "", page: "" }), active: mode === t.key })),
          ].map((t) => (
            <Link key={`${t.key || "all"}-${t.label}`} href={`/dashboard/insurance-claims${t.href}`}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${t.active ? "bg-brand-navy text-white" : "text-muted-foreground hover:bg-secondary"}`}>
              {t.label} <span className={`ml-1 ${t.active ? "text-white/70" : "text-muted-foreground/60"}`}>{t.count}</span>
            </Link>
          ))}
        </div>
      </div>

      {lineChipsOn && <StatusChips basePath="/dashboard/insurance-claims" paramKey="line" current={line ?? ""} params={{ ...sp, page: undefined }} chips={lineChips(data.byLine)} />}

      {data.byQueue && <StatusChips basePath="/dashboard/insurance-claims" paramKey="queue" current={queue ?? ""} params={{ ...sp, page: undefined }}
        chips={[{ value: "", label: "All claims", count: Number(data.s.total ?? 0), tone: "slate" }, ...QUEUES.map(([value, label]) => ({ value, label, count: Number(data.byQueue![value] ?? 0), tone: value === "overdue" ? "rose" as const : "sky" as const }))]} />}

      {openOver != null && (
        <p className="text-xs text-muted-foreground">
          Open claims intimated more than {openOver} days ago ·{" "}
          <Link href={withSegment("/dashboard/insurance-claims", segment)} className="text-primary hover:underline">Clear</Link>
        </p>
      )}

      {/* Search */}
      <div className="flex flex-wrap items-center gap-2">
      <form className="w-full max-w-sm">
        {segment && <input type="hidden" name="segment" value={segment} />}
        {line && <input type="hidden" name="line" value={line} />}
        {queue && <input type="hidden" name="queue" value={queue} />}
        {af && <input type="hidden" name={ADVANCED_FILTER_PARAM} value={af} />}
        {status && <input type="hidden" name="status" value={status} />}
        {mode && <input type="hidden" name="mode" value={mode} />}
        {openOver != null && <input type="hidden" name="open_over" value={openOver} />}
        {rmFilter.length > 0 && <input type="hidden" name="rm" value={rmFilter.join(",")} />}
        {branchFilter.length > 0 && <input type="hidden" name="branch" value={branchFilter.join(",")} />}
        <input name="q" defaultValue={q} placeholder={processOn ? "Search name, policy, claim or vehicle no…" : "Search proposer, policy no., insurer…"} className="input-base" />
      </form>
      <AdvancedFilterButton subject="claim" fieldOptions={data.advancedOptions} />
      {(q || advancedFilter) && <span className="text-sm text-muted-foreground">{data.filteredTotal} results</span>}
      </div>

      <div className="card-surface overflow-hidden">
        {data.rows.length === 0 ? (
          <div className="p-12 text-center text-sm text-muted-foreground">
            <FileText className="size-8 mx-auto text-muted-foreground/40" />
            <div className="mt-2 font-medium">No claims{mode ? ` — ${mode.charAt(0).toUpperCase() + mode.slice(1)}` : status ? ` in "${STATUS_META[status].label}"` : ""}.</div>
            <Link href={withSegment("/dashboard/insurance-claims/new", segment)} className="text-brand-cyan-deep hover:underline text-xs mt-1 inline-block">+ Log a claim</Link>
          </div>
        ) : (
          <ClaimSelection ids={data.rows.map((r) => r.c.id)} owners={data.owners}>
          <div className="table-scroll">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground border-b bg-secondary/30">
                <tr>
                  {ticks && <th className="w-8 py-2 pl-4"><TickAll /></th>}
                  <th className="text-left px-4 py-2 font-medium">Proposer</th>
                  <th className="text-left py-2 font-medium">Policy</th>
                  <th className="text-right py-2 font-medium">Claimed</th>
                  <th className="text-right py-2 font-medium">Settled</th>
                  <th className="text-left py-2 font-medium pl-4">Status</th>
                  <th className="text-left py-2 font-medium">Type</th>
                  {data.clocks && <th className="text-left py-2 font-medium">Next</th>}
                  <th className="text-left py-2 font-medium">TAT</th>
                  <th className="text-left py-2 font-medium pr-4">RM</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map(({ c, investorName, investorId, investorAvatarUrl, planName, rmName }) => {
                  const meta = STATUS_META[c.claimStatus] ?? STATUS_META.empty;
                  return (
                    <tr key={c.id} className="border-b last:border-0 hover:bg-secondary/40 transition-colors">
                      {ticks && <td className="py-2.5 pl-4"><Tick id={c.id} name={c.proposerName} /></td>}
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <Avatar src={investorAvatarUrl && investorId ? `/api/investors/${investorId}/avatar` : null} name={investorName ?? c.proposerName} size={26} />
                          <div>
                            <Link href={withSegment(`/dashboard/insurance-claims/${c.id}`, segment)} className="font-medium hover:underline">{c.proposerName}</Link>
                            {investorName && <div className="text-2xs text-muted-foreground">{investorName}</div>}
                            {processOn && no(c.details) && <div className="text-2xs text-muted-foreground">Claim <span className="font-mono">{no(c.details)}</span></div>}
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5">
                        <div className="text-sm">{c.insurer ?? "—"}</div>
                        <div className="text-2xs text-muted-foreground font-mono">{c.policyNumber ?? planName ?? "—"}</div>
                      </td>
                      <td className="py-2.5 text-right tabular-nums">{formatINR(Number(c.claimedAmount ?? 0))}</td>
                      <td className="py-2.5 text-right tabular-nums">{formatINR(Number(c.settledAmount ?? 0))}</td>
                      <td className="py-2.5 pl-4"><span className={`chip ${meta.tone}`}>{meta.label}</span></td>
                      <td className="py-2.5 text-xs">{c.claimType ? TYPE_LABEL[c.claimType] ?? c.claimType : "—"}</td>
                      {data.clocks && <td className="py-2.5 pr-3 text-xs"><ReplyDue clock={data.clocks.get(c.id) ?? null} closed={!OPEN_SET.includes(c.claimStatus)} /></td>}
                      <td className="py-2.5 text-xs"><TatCell status={c.claimStatus} intimationDate={c.intimationDate} settlementDate={c.settlementDate} /></td>
                      <td className="py-2.5 text-xs pr-4">{rmName ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="px-4 pb-3 pt-1">
              <Pager page={page} totalPages={Math.ceil(data.filteredTotal / PAGE_SIZE)} total={data.filteredTotal} pageSize={PAGE_SIZE} rows={{ list: "claims", fallback: DEFAULT_ROWS }} />
            </div>
          </div>
          </ClaimSelection>
        )}
      </div>
    </div>
  );
}

/** The claim number, else the intimation number. */
const no = (d: unknown): string => { const x = (d ?? {}) as Record<string, unknown>; return String(x.claimNo || x.intimationNo || ""); };
const OPEN_SET = OPEN_CLAIM_STATUSES as readonly string[];
function TatCell({ status, intimationDate, settlementDate }: { status: string; intimationDate: string | null; settlementDate: string | null }) {
  if (OPEN_SET.includes(status)) {
    const age = claimAgeDays(intimationDate);
    if (age == null) return <span className="text-muted-foreground">—</span>;
    const tone = age > 90 ? "text-rose-600" : age > 60 ? "text-amber-600" : "text-muted-foreground";
    return <span className={`tabular-nums font-medium ${tone}`}>{age}d open</span>;
  }
  const tat = claimTatDays(intimationDate, settlementDate);
  if (tat == null) return <span className="text-muted-foreground">—</span>;
  return <span className="tabular-nums">{tat} days</span>;
}

function Kpi({ label, value, icon: Icon, tone }: { label: string; value: string; icon: any; tone: "cyan" | "amber" | "emerald" }) {
  const c = tone === "amber" ? "text-amber-600" : tone === "emerald" ? "text-emerald-600" : "text-brand-cyan-deep";
  return (
    <div className="kpi-card">
      <div className="flex items-center justify-between">
        <span className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground">{label}</span>
        <Icon className={`size-4 ${c}`} />
      </div>
      <div className="text-2xl font-bold mt-1.5 tabular-nums">{value}</div>
    </div>
  );
}
