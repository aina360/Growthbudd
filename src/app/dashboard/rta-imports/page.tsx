import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * /dashboard/rta-imports — registry feed control room.
 *
 * For each file kind we know about, show:
 *   - Last successful upload (date, who uploaded it)
 *   - Next expected upload (computed from cadence)
 *   - "Late by N days" warning if past grace window
 *
 * Plus a recent-uploads history table and a single + button that opens the
 * upload dialog.
 */
import Link from "next/link";
import { and, eq, sql } from "drizzle-orm";
import { FileText, CheckCircle2, AlertTriangle, Clock, ArrowRight, Inbox } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { formatDate, formatRelative, formatINR } from "@/lib/utils";
import {
  RTA_FILE_TYPES,
  RTA_FILE_TYPE_BY_KIND,
  nextExpectedDate,
  daysLate,
  cadenceLabel,
} from "@/lib/rta/file-types";
import { RtaUploadButton, RtaBulkUploadButton, RtaMailboxSyncButton, RtaUploadStep } from "./client";
import { ReportCodeUpload } from "@/components/rta/ReportCodeUpload";
import { HistoryFilters } from "@/components/rta/HistoryFilters";
import { RtaHelp } from "@/components/rta/RtaHelp";
import { loadImportHistory, loadMailSubscriptions, parseHistoryFilters, PER_PAGE, type HistoryFilters as Filters } from "@/lib/rta/import-history";
import { getMailbackPasswords, getSourceAddresses, listPasswordEntries } from "@/lib/rta/mailback-config";
import { rtaForwardAddresses } from "@/db/schema/rta_forward_addresses";
import { can } from "@/lib/auth/rbac";
import { RtaImportsTable } from "@/components/rta/RtaImportsTable";
import { buttonClass } from "@/components/ui/button-class";
import { rtaQueueDepth } from "@/lib/rta/queue-status";
import { loadBookBreakdown, bookBreakdownNotes, type BookBreakdown } from "@/lib/metrics/book-breakdown";

export const dynamic = "force-dynamic";

const TABS = [
  { key: "upload", label: "Upload files" },
  { key: "history", label: "Import history" },
  { key: "help", label: "Help" },
] as const;
type Tab = (typeof TABS)[number]["key"];

export default async function RtaImportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  const sp = await searchParams;
  const tab: Tab = sp.tab === "history" || sp.tab === "help" ? sp.tab : "upload";
  const filters = parseHistoryFilters(sp);
  const canSetUp = can(session.roles, "transactions.execute", session.permissions);

  const data = await withTenant(session.tenantId, async (tx) => {
    // Latest successful import per kind
    const latest = await tx.execute(sql`
      SELECT DISTINCT ON (kind)
        kind, source, period_end, status, parsed_at, rows_imported, rows_skipped, created_at, file_name
      FROM rta_file_imports
      WHERE status IN ('completed', 'partial') AND deleted_at IS NULL
      ORDER BY kind, period_end DESC, created_at DESC
    `);

    // Recent history (last 100 imports across all kinds — a firm asking for 14 reports gets that many a day)
    const recent = await tx.execute(sql`
      SELECT
        rfi.id, rfi.source, rfi.kind, rfi.period_start, rfi.period_end,
        rfi.file_name, rfi.status, rfi.rows_total, rfi.rows_imported,
        rfi.rows_skipped, rfi.rows_failed, rfi.created_at, rfi.parsed_at, rfi.remarks, (rfi.file_key IS NOT NULL AND rfi.file_key <> '') AS has_file,
        -- A SIP register explains its left-out rows in the first one or two entries of errors (row 0). Only those two are read, so a long errors list costs nothing.
        CASE WHEN rfi.kind = 'monthly_sip_book' THEN
          NULLIF(CONCAT_WS(' ',
            CASE WHEN rfi.errors->0->>'row' = '0' THEN rfi.errors->0->>'reason' END,
            CASE WHEN rfi.errors->1->>'row' = '0' THEN rfi.errors->1->>'reason' END), '')
        END AS note,
        u.name AS uploaded_by_name
      FROM rta_file_imports rfi
      LEFT JOIN users u ON u.id = rfi.uploaded_by
      WHERE rfi.deleted_at IS NULL
      ORDER BY rfi.created_at DESC
      LIMIT 100
    `);

    // Trash — soft-deleted import records, recoverable.
    const trashed = await tx.execute(sql`
      SELECT
        rfi.id, rfi.source, rfi.kind, rfi.period_start, rfi.period_end,
        rfi.file_name, rfi.status, rfi.rows_total, rfi.rows_imported,
        rfi.rows_skipped, rfi.rows_failed, rfi.created_at, rfi.parsed_at, rfi.remarks, (rfi.file_key IS NOT NULL AND rfi.file_key <> '') AS has_file,
        rfi.deleted_at, u.name AS uploaded_by_name
      FROM rta_file_imports rfi
      LEFT JOIN users u ON u.id = rfi.uploaded_by
      WHERE rfi.deleted_at IS NOT NULL
      ORDER BY rfi.deleted_at DESC
      LIMIT 20
    `);

    // How many files arrived by mail in the last 14 days and were NOT imported. The list itself lives on
    // /dashboard/rta-imports/received (every file, imported or not); here only the number, on its button.
    let notImportedByMail = 0;
    try {
      await tx.execute(sql`SAVEPOINT rta_skipped`);
      const r = await tx.execute(sql`
        SELECT count(*)::int AS n
          FROM rta_inbound_messages m, jsonb_array_elements(COALESCE(m.attachments, '[]'::jsonb)) a
         WHERE m.created_at > now() - interval '14 days'
           AND a->>'outcome' IN ('unrecognised', 'error')
      `);
      notImportedByMail = Number((r.rows[0] as { n: number } | undefined)?.n ?? 0);
      await tx.execute(sql`RELEASE SAVEPOINT rta_skipped`);
    } catch {
      await tx.execute(sql`ROLLBACK TO SAVEPOINT rta_skipped`);
    }

    // What the imports built: clients / AUM / SIPs by record state, so a firm comparing the dashboard with the
    // registrar's own totals can see which of the usual reasons applies. A read that fails never hides the page.
    let breakdown: BookBreakdown | null = null;
    try {
      await tx.execute(sql`SAVEPOINT rta_breakdown`);
      breakdown = await loadBookBreakdown(tx, session.tenantId);
      await tx.execute(sql`RELEASE SAVEPOINT rta_breakdown`);
    } catch (err) {
      await tx.execute(sql`ROLLBACK TO SAVEPOINT rta_breakdown`);
      console.error("[rta-imports] book breakdown failed", { tenantId: session.tenantId, err });
    }

    const history = tab === "history" ? await loadImportHistory(tx, filters) : null;
    let subs: Subscriptions | null = null;
    if (tab === "history") {
      const pw = await getMailbackPasswords(tx, session.tenantId);
      const [fwd] = canSetUp
        ? await tx
            .select({ address: rtaForwardAddresses.address })
            .from(rtaForwardAddresses)
            .where(and(eq(rtaForwardAddresses.tenantId, session.tenantId), eq(rtaForwardAddresses.isActive, true)))
            .limit(1)
        : [];
      subs = {
        address: fwd?.address ?? null,
        mailboxes: canSetUp ? await getSourceAddresses(tx, session.tenantId) : [],
        passwords: {
          cams: listPasswordEntries(pw, "cams").map((e) => e.label),
          kfintech: listPasswordEntries(pw, "kfintech").map((e) => e.label),
        },
        bySource: await loadMailSubscriptions(tx),
      };
    }

    return {
      history,
      subs,
      notImportedByMail,
      breakdown,
      latestByKind: new Map((latest.rows as any[]).map((r) => [r.kind, r])),
      recent: recent.rows as any[],
      trashed: trashed.rows as any[],
    };
  });

  // Files of this firm still in the line. One worker reads one file at a time for
  // every firm, so a file can sit "uploaded" for a while: say so rather than let it
  // look lost.
  const inLine = data.recent.filter((r) => ["uploaded", "queued", "parsing"].includes(String(r.status)));
  const queue = inLine.length ? await rtaQueueDepth() : null;

  const now = new Date();
  const tiles = RTA_FILE_TYPES.map((t) => {
    const last = data.latestByKind.get(t.kind);
    const lastDate = last?.period_end ? new Date(last.period_end) : null;
    const nextExpected = nextExpectedDate(t.cadence, lastDate, now);
    const late = daysLate(t.cadence, lastDate, t.graceDays, now);
    return {
      ...t,
      last,
      lastDate,
      nextExpected,
      late,
    };
  });

  // Summary counters.
  const totalConfigured = RTA_FILE_TYPES.length;
  const upToDateCount = tiles.filter((t) => t.last && t.late === 0).length;
  const lateCount = tiles.filter((t) => t.late > 0).length;
  const actionableRecent = data.recent.filter((row) => row.status !== "rejected");
  const failedImports = actionableRecent.filter((row) => row.status === "failed").length;
  const processedRows = actionableRecent.reduce((sum, row) => sum + Number(row.rows_total ?? 0), 0);
  const exceptionRows = actionableRecent.reduce((sum, row) => sum + Number(row.rows_failed ?? 0) + Number(row.rows_skipped ?? 0), 0);
  const exceptionRate = processedRows > 0 ? exceptionRows / processedRows : 0;
  const freshnessScore = totalConfigured > 0 ? upToDateCount / totalConfigured : 0;
  const reliabilityScore = actionableRecent.length > 0 ? 1 - failedImports / actionableRecent.length : 0;
  const qualityScore = Math.max(0, 1 - exceptionRate);
  const trustScore = Math.round((freshnessScore * 0.55 + reliabilityScore * 0.25 + qualityScore * 0.2) * 100);

  // "What to do next": late files first (dashboards are already wrong), then
  // scheduled files never received (in the order the registry lists them,
  // daily feed first), then the row exceptions. At most four numbered steps;
  // the file cards below carry the rest.
  type Step = { key: string; kind?: string; text: string; note?: string; late?: boolean; href?: string };
  const allSteps: Step[] = [
    ...tiles
      .filter((t) => t.last && t.late > 0)
      .map((t) => ({ key: t.kind, kind: t.kind, text: `Upload ${t.label}`, note: `${t.late} day${t.late === 1 ? "" : "s"} late`, late: true })),
    ...tiles
      .filter((t) => !t.last && t.cadence.every !== "adhoc")
      .map((t) => ({ key: t.kind, kind: t.kind, text: `Upload ${t.label}`, note: "never received" })),
    ...(exceptionRows > 0
      ? [{ key: "exceptions", text: `Review ${exceptionRows.toLocaleString("en-IN")} row exceptions`, href: "/dashboard/rta-imports/exceptions" }]
      : []),
  ];
  const MAX_STEPS = 4;
  // Keep the exceptions step even when uploads fill the list.
  const exceptionStep = allSteps.find((s) => s.key === "exceptions");
  const uploadSteps = allSteps.filter((s) => s.key !== "exceptions");
  const shownUploads = uploadSteps.slice(0, exceptionStep ? MAX_STEPS - 1 : MAX_STEPS);
  const steps = exceptionStep ? [...shownUploads, exceptionStep] : shownUploads;
  const moreUploads = uploadSteps.length - shownUploads.length;

  return (
    <div className="space-y-6 max-w-7xl">
      <PageHeaderCard title={<><FileText className="size-6 text-muted-foreground" /> RTA File Imports</>} actions={<><div className="flex items-center gap-2 flex-wrap">
          <Link href="/dashboard/rta-imports/received" className={buttonClass("secondary")}>
            <Inbox className="size-4" /> Files received by mail
            {data.notImportedByMail > 0 && (
              <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-2xs font-semibold text-amber-800 tabular-nums" title="Received in the last 14 days and not imported">
                {data.notImportedByMail}
              </span>
            )}
          </Link>
          <RtaMailboxSyncButton />
          <RtaBulkUploadButton />
          <RtaUploadButton />
        </div></>} />

      <nav aria-label="RTA import sections" className="border-b border-border">
        <ul className="-mb-px flex gap-1 overflow-x-auto">
          {TABS.map((t) => (
            <li key={t.key}>
              <Link
                href={`/dashboard/rta-imports?tab=${t.key}`}
                aria-current={t.key === tab ? "page" : undefined}
                className={`inline-flex h-10 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors ${
                  t.key === tab ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {t.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {tab === "help" && <RtaHelp />}

      {tab === "history" && data.history && (
        <>
          <HistoryFilters initial={{ registrar: filters.registrar, group: filters.group, from: filters.from, to: filters.to, q: filters.q, per: filters.per }} />
          {data.subs && <SubscriptionDetails s={data.subs} />}
          <RtaImportsTable key={JSON.stringify(filters)} recent={data.history.rows as any[]} trashed={data.trashed as any[]} />
          <Pager total={data.history.total} f={filters} />
          {data.breakdown && <BookBreakdownCard b={data.breakdown} />}
        </>
      )}

      {tab === "upload" && (
        <>
      <ReportCodeUpload />

      {inLine.length > 0 && (
        <section aria-live="polite" className="rounded-lg border border-border bg-secondary/40 px-4 py-3 text-sm">
          <span className="font-medium">
            {inLine.length} file{inLine.length === 1 ? "" : "s"} of yours {inLine.length === 1 ? "is" : "are"} waiting to be read
          </span>
          {queue
            ? ` — the importer reads one file at a time for every firm${queue.active ? " and is busy with one now" : ""}; ${queue.waiting} ${queue.waiting === 1 ? "job is" : "jobs are"} in line. `
            : " — the importer reads one file at a time for every firm. "}
          <span className="text-muted-foreground">
            Nothing is lost: the file shows here as Uploaded, then Parsing, then its result. Files you upload yourself go ahead of the automatic mailbox imports.
          </span>
        </section>
      )}

      {/* What to do next — numbered, in order of consequence. */}
      <section aria-labelledby="rta-next-steps" className="card-surface p-4">
        <h2 id="rta-next-steps" className="text-sm font-semibold text-foreground">What to do next</h2>
        {steps.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">Nothing to do. Every scheduled file is up to date and no rows need review.</p>
        ) : (
          <>
            <ol className="mt-3 flex flex-wrap gap-x-6 gap-y-3 text-sm">
              {steps.map((s, i) => (
                <li key={s.key} className="flex min-w-0 items-start gap-2">
                  <span
                    aria-hidden
                    className="grid size-6 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold tabular-nums text-foreground"
                  >
                    {i + 1}
                  </span>
                  <span className="pt-0.5">
                    {s.href ? (
                      <Link href={s.href} className="inline-flex items-center gap-1 font-medium text-foreground hover:underline">
                        {s.text} <ArrowRight className="size-3.5" aria-hidden />
                      </Link>
                    ) : (
                      <RtaUploadStep kind={s.kind!}>{s.text}</RtaUploadStep>
                    )}
                    {s.note && (
                      <span className={s.late ? "text-rose-700" : "text-muted-foreground"}> ({s.note})</span>
                    )}
                  </span>
                </li>
              ))}
            </ol>
            {moreUploads > 0 && (
              <p className="mt-2 text-xs text-muted-foreground">
                {moreUploads} more file type{moreUploads === 1 ? "" : "s"} to upload: see the cards below.
              </p>
            )}
          </>
        )}
      </section>

      {/* Summary strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <SummaryTile
          label="Data trust score"
          value={`${trustScore}%`}
          sub={trustScore >= 90 ? "healthy for client reporting" : trustScore >= 70 ? "review freshness or exceptions" : "do not rely on downstream totals yet"}
          tone={trustScore >= 90 ? "emerald" : trustScore >= 70 ? "muted" : "rose"}
        />
        <SummaryTile
          label="File types configured"
          value={String(totalConfigured)}
          sub="across all registrars"
          tone="muted"
        />
        <SummaryTile
          label="Up to date"
          value={`${upToDateCount} / ${totalConfigured}`}
          sub="received on schedule"
          tone="emerald"
        />
        <SummaryTile
          label="Late"
          value={String(lateCount)}
          sub={lateCount > 0 ? "needs your attention" : "all clear"}
          tone={lateCount > 0 ? "rose" : "emerald"}
        />
        <SummaryTile
          label="Row exceptions"
          href={exceptionRows > 0 ? "/dashboard/rta-imports/exceptions" : undefined}
          value={exceptionRows.toLocaleString("en-IN")}
          sub={processedRows ? `${(exceptionRate * 100).toFixed(1)}% of ${processedRows.toLocaleString("en-IN")} rows` : "no rows processed yet"}
          tone={exceptionRate > 0.05 ? "rose" : exceptionRows > 0 ? "muted" : "emerald"}
        />
      </div>

      {/* Per-file-kind tiles */}
      <section>
        <h2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground mb-3">
          File types and last upload
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {tiles.map((t) => (
            <FileKindTile key={t.kind} t={t} />
          ))}
        </div>
      </section>

        </>
      )}
    </div>
  );
}

type Subscriptions = {
  address: string | null;
  mailboxes: string[];
  passwords: { cams: string[]; kfintech: string[] };
  bySource: Awaited<ReturnType<typeof loadMailSubscriptions>>;
};

/** Per registrar: how the mailbox import is set up and what it has brought. */
function SubscriptionDetails({ s }: { s: Subscriptions }) {
  const blocks = (["cams", "kfintech"] as const).map((src) => ({
    src,
    label: src === "cams" ? "CAMS" : "KFintech",
    got: s.bySource.find((b) => b.source === src),
    passwords: s.passwords[src],
  }));
  return (
    <div className="space-y-2">
      {blocks.map((b) => (
        <details key={b.src} className="card-surface">
          <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3">
            <span className="font-semibold text-primary">{b.label} subscription details</span>
            <span className="text-xs text-muted-foreground">
              {b.got?.last_at ? `Last file by mail ${formatRelative(b.got.last_at)}` : "No file by mail yet"}
            </span>
          </summary>
          <dl className="grid gap-x-6 gap-y-2 border-t border-border px-4 py-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">ARN in the mails</dt>
              <dd>{b.got?.arns?.length ? b.got.arns.map((a) => `ARN-${a}`).join(", ") : "Not stated yet"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Files by mail, last 30 days</dt>
              <dd className="tabular-nums">{b.got?.files_30d ?? 0}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Forwarded from</dt>
              <dd className="break-all">{b.got?.mailboxes?.length ? b.got.mailboxes.join(", ") : "—"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">ZIP passwords saved</dt>
              <dd>{b.passwords.length ? b.passwords.join(", ") : "None — locked files from this registrar cannot be opened"}</dd>
            </div>
          </dl>
        </details>
      ))}
      {(s.address || s.mailboxes.length > 0) && (
        <p className="text-xs text-muted-foreground">
          {s.address && <>Forward registrar mails to <span className="font-medium text-foreground">{s.address}</span>. </>}
          {s.mailboxes.length > 0 && <>Registered mailboxes: {s.mailboxes.join(", ")}. </>}
          <Link href="/dashboard/settings/integrations" className="text-primary hover:underline">Change in Settings → Integrations</Link>
        </p>
      )}
    </div>
  );
}

function Pager({ total, f }: { total: number; f: Filters }) {
  const pages = Math.max(1, Math.ceil(total / f.per));
  const href = (patch: { page?: number; per?: number }) => {
    const p = new URLSearchParams({ tab: "history", from: f.from, to: f.to });
    if (f.registrar !== "all") p.set("reg", f.registrar);
    if (f.group !== "all") p.set("type", f.group);
    if (f.q) p.set("q", f.q);
    const per = patch.per ?? f.per;
    if (per !== 20) p.set("per", String(per));
    const page = patch.page ?? f.page;
    if (page > 1) p.set("page", String(page));
    return `/dashboard/rta-imports?${p.toString()}`;
  };
  const first = total ? (f.page - 1) * f.per + 1 : 0;
  const last = Math.min(total, f.page * f.per);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <div className="flex items-center gap-2 text-muted-foreground">
        Rows per page
        {PER_PAGE.map((n) => (
          <Link
            key={n}
            href={href({ per: n, page: 1 })}
            aria-current={n === f.per ? "true" : undefined}
            className={`rounded-md px-2 py-0.5 tabular-nums ${n === f.per ? "bg-primary/10 font-medium text-primary" : "hover:bg-secondary"}`}
          >
            {n}
          </Link>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground tabular-nums">{first}–{last} of {total.toLocaleString("en-IN")}</span>
        {f.page > 1 && <Link href={href({ page: f.page - 1 })} className={buttonClass("secondary", "sm")}>Previous</Link>}
        {f.page < pages && <Link href={href({ page: f.page + 1 })} className={buttonClass("secondary", "sm")}>Next</Link>}
      </div>
    </div>
  );
}

function BookBreakdownCard({ b }: { b: BookBreakdown }) {
  const notes = bookBreakdownNotes(b);
  const rows: Array<{ label: string; r: { clients: number; aum: number; sip: number }; counted: boolean }> = [
    { label: "Live clients (counted on the dashboards)", r: b.live, counted: true },
    { label: "Closed / exited", r: b.closedOrExited, counted: false },
    { label: "In the Trash", r: b.inTrash, counted: false },
    { label: "Merged into another client", r: b.mergedAway, counted: false },
  ];
  return (
    <div className="card-surface p-4 space-y-3">
      <div>
        <h2 className="text-sm font-semibold">What these imports built — check against the registrar&apos;s totals</h2>
        <p className="text-sm text-muted-foreground">
          If the registrar&apos;s own AUM, SIP or client totals differ from the dashboard, this shows where each client, rupee of AUM and SIP is
          held. Only live clients are counted on the dashboards.
        </p>
      </div>
      <div className="table-scroll">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-1 pr-3 font-medium">Records</th>
              <th className="py-1 pr-3 font-medium text-right">Clients</th>
              <th className="py-1 pr-3 font-medium text-right">AUM</th>
              <th className="py-1 font-medium text-right">Active SIPs / month</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.label} className={x.counted ? "font-medium" : "text-muted-foreground"}>
                <td className="py-1 pr-3">{x.label}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{x.r.clients.toLocaleString("en-IN")}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{formatINR(x.r.aum)}</td>
                <td className="py-1 text-right tabular-nums">{formatINR(x.r.sip)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {b.live.funded.toLocaleString("en-IN")} live clients hold money · {b.folios.total.toLocaleString("en-IN")} folios ({b.folios.unvalued.toLocaleString("en-IN")} without a value) ·{" "}
        {b.sips.active.toLocaleString("en-IN")} active SIP registrations · {b.sips.ended.toLocaleString("en-IN")} stopped / completed / rejected
      </p>
      {notes.length > 0 ? (
        <ul className="text-sm list-disc pl-5 space-y-1">
          {notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Every record is live, funded, valued and unique.</p>
      )}
    </div>
  );
}

function FileKindTile({ t }: { t: (typeof RTA_FILE_TYPES)[number] & { last: any; lastDate: Date | null; nextExpected: Date | null; late: number } }) {
  const status: "fresh" | "late" | "missing" =
    !t.last ? "missing" : t.late > 0 ? "late" : "fresh";
  // Up to date = success, late = danger. Never received is neutral: nothing
  // has gone wrong yet, and painting it amber made a new firm's page a wall
  // of warnings.
  const ringCls =
    status === "fresh"
      ? "border-emerald-200"
      : status === "late"
        ? "border-rose-300"
        : "border-border";

  return (
    <div className={`card-elevated p-4 border ${ringCls}`}>
      <div className="flex items-start gap-3">
        <div className="size-9 rounded-lg bg-brand-cyan-light text-brand-cyan-deep grid place-items-center flex-shrink-0">
          <FileText className="size-4" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold">{t.label}</div>
          <div className="text-2xs text-muted-foreground mt-0.5 leading-snug">
            {t.short}
          </div>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 text-2xs">
        <Field label="Cadence" value={cadenceLabel(t.cadence)} />
        <Field
          label="Last received"
          value={t.last ? formatRelative(t.last.created_at) : "Never"}
          tone={t.last ? "default" : "muted"}
        />
        <Field
          label="Period"
          value={t.last ? formatDate(t.last.period_end) : "—"}
        />
        <Field
          label="Next expected"
          value={t.nextExpected ? formatDate(t.nextExpected) : "Ad-hoc"}
          tone={status === "late" ? "rose" : "default"}
        />
      </div>

      {status === "late" && (
        <div className="mt-3 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="size-3.5 flex-shrink-0" />
          <span>
            <strong>{t.late} day{t.late === 1 ? "" : "s"} late.</strong> Upload to keep dashboards accurate.
          </span>
        </div>
      )}
      {status === "missing" && t.cadence.every !== "adhoc" && (
        <div className="mt-3 rounded-lg bg-secondary/60 border border-border px-3 py-2 text-xs text-muted-foreground flex items-center gap-2">
          <Clock className="size-3.5 flex-shrink-0" />
          <span>Never received. Upload your first file to populate downstream data.</span>
        </div>
      )}
      {status === "fresh" && (
        <div className="mt-3 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="size-3.5 flex-shrink-0" />
          <span>
            Up to date · {t.last.rows_imported ?? 0} rows imported
            {(t.last.rows_skipped ?? 0) > 0 ? ` · ${t.last.rows_skipped} skipped` : ""}.
          </span>
        </div>
      )}
    </div>
  );
}

function Field({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "rose" | "muted";
}) {
  return (
    <div>
      <div className="text-2xs uppercase tracking-wider text-muted-foreground">{label}</div>
      <div
        className={`font-medium ${tone === "rose" ? "text-rose-700" : tone === "muted" ? "text-muted-foreground" : ""
          }`}
      >
        {value}
      </div>
    </div>
  );
}

function SummaryTile({
  label,
  value,
  sub,
  tone,
  href,
}: {
  label: string;
  value: string;
  sub: string;
  tone: "muted" | "emerald" | "rose";
  /** Makes the whole tile a link to where the number can be worked. */
  href?: string;
}) {
  const cls =
    tone === "emerald"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : tone === "rose"
        ? "bg-rose-50 text-rose-700 border-rose-200"
        : "bg-secondary/40 text-muted-foreground border-border";
  const body = (
    <>
      <div className="text-xs uppercase tracking-wider opacity-80">{label}</div>
      <div className="text-2xl font-bold tabular-nums mt-1">{value}</div>
      <div className="text-2xs opacity-70 mt-0.5">
        {sub}
        {href && <span className="ml-1 font-semibold underline-offset-2 group-hover:underline">· see by reason →</span>}
      </div>
    </>
  );
  return href ? (
    <Link href={href} className={`group card-elevated block p-4 border transition-shadow hover:shadow-md ${cls}`}>
      {body}
    </Link>
  ) : (
    <div className={`card-elevated p-4 border ${cls}`}>{body}</div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    completed: "bg-emerald-50 text-emerald-700",
    partial: "bg-amber-50 text-amber-700",
    failed: "bg-rose-50 text-rose-700",
    parsing: "bg-blue-50 text-blue-700",
    uploaded: "bg-blue-50 text-blue-700",
    // "rejected" is the not-ours case (an archive encrypted with another
    // platform's password). Routine and unactionable, so it reads neutral —
    // showing it in red buried the failures that DO need attention.
    rejected: "bg-secondary text-muted-foreground",
  };
  return (
    <span className={`text-2xs px-2 py-0.5 rounded-full ${map[status] ?? "bg-secondary text-muted-foreground"}`}>
      {status === "rejected" ? "not ours" : status}
    </span>
  );
}
