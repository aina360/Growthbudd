/**
 * /dashboard/rta-imports/received — every file the RTA mailbox received, and what became of it.
 *
 * This replaced a card on the RTA File Imports page that listed only the failures (30 rows, 14 days). Here the
 * whole picture: imported, already imported, not recognised, could not be fetched, and mails that carried no
 * file at all. See lib/rta/received-mail.ts.
 */
import Link from "next/link";
import { Inbox } from "lucide-react";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { InlineEmpty } from "@/components/common/EmptyState";
import { Pager } from "@/components/common/Pager";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { formatDate } from "@/lib/utils";
import { RTA_FILE_TYPE_BY_KIND } from "@/lib/rta/file-types";
import {
  RECEIVED_DAY_CHOICES,
  RECEIVED_PAGE_SIZE,
  STATE_LABEL,
  isImportedState,
  linkHost,
  loadReceivedMail,
  parseDays,
  parseShow,
  parseSource,
  type ReceivedShow,
  type ReceivedSource,
} from "@/lib/rta/received-mail";
import { rowsPerPage } from "@/lib/list-rows/server";

export const dynamic = "force-dynamic";

const kindLabel = (k: string | null) =>
  k ? ((RTA_FILE_TYPE_BY_KIND as Record<string, { label: string } | undefined>)[k]?.label ?? k.replace(/_/g, " ")) : null;

export default async function ReceivedMailPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  const size = await rowsPerPage("received-mail", RECEIVED_PAGE_SIZE);
  const sp = await searchParams;
  const days = parseDays(sp.days);
  const show = parseShow(sp.show);
  const source = parseSource(sp.src);
  const page = Number(sp.page) || 1;

  const data = await withTenant(
    session.tenantId,
    (tx) => loadReceivedMail(tx, { days, show, source, page, size }),
    { userId: session.userId, branchId: session.branchId, roles: session.roles },
  );

  const href = (over: Partial<{ days: number; show: ReceivedShow; src: ReceivedSource }>) => {
    const q = new URLSearchParams();
    const d = over.days ?? days, s = over.show ?? show, r = over.src ?? source;
    if (d !== 30) q.set("days", String(d));
    if (s !== "all") q.set("show", s);
    if (r !== "all") q.set("src", r);
    const qs = q.toString();
    return `/dashboard/rta-imports/received${qs ? `?${qs}` : ""}`;
  };
  const chip = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${active ? "border-foreground bg-foreground text-background" : "border-border bg-card text-muted-foreground hover:bg-secondary"}`;

  return (
    <div className="space-y-6 max-w-7xl">
      <PageHeaderCard
        breadcrumb={[{ label: "RTA File Imports", href: "/dashboard/rta-imports" }, { label: "Files received by mail" }]}
        title={<><Inbox className="size-6 text-muted-foreground" /> Files received by mail</>}
        subtitle="Everything the firm's RTA mailbox received from CAMS and KFintech, and what became of each file."
      />

      <div className="card-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={href({ show: "all" })} className={chip(show === "all")}>All <b className="tabular-nums">{data.counts.all.toLocaleString("en-IN")}</b></Link>
          <Link href={href({ show: "imported" })} className={chip(show === "imported")}>Imported <b className="tabular-nums">{data.counts.imported.toLocaleString("en-IN")}</b></Link>
          <Link href={href({ show: "not_imported" })} className={chip(show === "not_imported")}>
            Not imported <b className="tabular-nums">{data.counts.notImported.toLocaleString("en-IN")}</b>
          </Link>
          <span className="mx-1 h-4 w-px bg-border" aria-hidden />
          {(["all", "cams", "kfintech"] as const).map((s) => (
            <Link key={s} href={href({ src: s })} className={chip(source === s)}>{s === "all" ? "Both registrars" : s === "cams" ? "CAMS" : "KFintech"}</Link>
          ))}
          <span className="mx-1 h-4 w-px bg-border" aria-hidden />
          {RECEIVED_DAY_CHOICES.map((d) => (
            <Link key={d} href={href({ days: d })} className={chip(days === d)}>{d} days</Link>
          ))}
        </div>

        <details className="text-sm">
          <summary className="cursor-pointer font-medium">How a file reaches the CRM — and what to do when it does not</summary>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-muted-foreground">
            <li>
              <b className="text-foreground">Attached to the mail</b> — imported on its own (a ZIP needs its password saved under Settings → Integrations → RTA Mailback;
              a registrar can set a different one on each request).
            </li>
            <li>
              <b className="text-foreground">A download link in the mail</b> — imported only when the link gives the file itself. A registrar&apos;s portal link that asks
              you to sign in cannot be fetched by the CRM: those rows say so. Ask the registrar to send that report as an email attachment, or
              download it from their portal and use <b className="text-foreground">Upload file</b> (any size).
            </li>
            <li>
              <b className="text-foreground">Upload file</b> on RTA File Imports — pick the report type, choose the file, add the ZIP password if it has one. Works for anything.
            </li>
            <li>
              <b className="text-foreground">Forward the mail</b> to the firm&apos;s RTA forwarding address (Settings → Integrations → RTA Mailback) — it is read like an automatic one.
            </li>
            <li>
              A row marked <b className="text-foreground">report not recognised</b> means neither the file name nor the mail names a CAMS / KFintech report the CRM reads: upload it by hand and pick its type.
            </li>
          </ol>
        </details>
      </div>

      {data.rows.length === 0 ? (
        <div className="card-surface">
          <InlineEmpty message={`Nothing ${show === "all" ? "was received" : show === "imported" ? "was imported" : "is waiting"} in the last ${days} days${source === "all" ? "" : ` from ${source === "cams" ? "CAMS" : "KFintech"}`}.`} />
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm table-raw">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-4 py-2.5 font-medium">Received</th>
                <th className="py-2.5 font-medium">Registrar</th>
                <th className="py-2.5 font-medium">File / link</th>
                <th className="py-2.5 font-medium">Report</th>
                <th className="py-2.5 font-medium">What became of it</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r, i) => {
                const ok = isImportedState(r.state);
                return (
                  <tr key={i} className="border-b last:border-0 align-top hover:bg-accent/40">
                    <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-muted-foreground">{r.receivedAt ? formatDate(r.receivedAt) : "—"}</td>
                    <td className="py-2.5 pr-4 text-xs uppercase tracking-wide">{r.source ?? "—"}</td>
                    <td className="py-2.5 max-w-[26rem]">
                      {r.filename ? (
                        r.isLink ? (
                          <span title={r.filename}>
                            <span className="text-muted-foreground">Link in the mail · </span>
                            <span className="font-medium">{linkHost(r.filename)}</span>
                          </span>
                        ) : r.importId ? (
                          <Link href={`/dashboard/rta-imports/${r.importId}`} className="font-medium text-brand-cyan-deep hover:underline break-all">{r.filename}</Link>
                        ) : (
                          <span className="font-medium break-all">{r.filename}</span>
                        )
                      ) : (
                        <span className="text-muted-foreground">(no file in this mail)</span>
                      )}
                      {r.subject && <div className="text-2xs text-muted-foreground line-clamp-2 break-words" title={r.subject}>{r.subject}</div>}
                    </td>
                    <td className="py-2.5 text-xs">{kindLabel(r.kind) ?? <span className="text-muted-foreground">—</span>}</td>
                    <td className="py-2.5 pr-4 max-w-[30rem]">
                      <span className={`inline-block rounded px-1.5 py-0.5 text-2xs font-medium ${ok ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>
                        {STATE_LABEL[r.state]}
                      </span>
                      {r.reason && <div className="mt-0.5 text-2xs text-muted-foreground whitespace-normal break-words">{r.reason}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="px-3 pb-3">
            <Pager page={data.page} totalPages={data.totalPages} total={data.total} pageSize={size} rows={{ list: "received-mail", fallback: RECEIVED_PAGE_SIZE }} />
          </div>
        </div>
      )}
    </div>
  );
}
