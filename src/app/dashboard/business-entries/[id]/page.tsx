import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { ChevronLeft, User, Calendar, Briefcase } from "lucide-react";
import { withTenant } from "@/db/client";
import { businessEntries, businessEntryLines, investors, users } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { isClientVisible } from "@/lib/transactions/client-scope";
import { formatINR } from "@/lib/utils";
import { ASSET_CLASS_LABELS, ASSET_CLASS_ORDER, type AssetClass } from "@/lib/business/asset-class";
import { BusinessEntryActions } from "@/components/business/BusinessEntryActions";
import { RecordProvenance } from "@/components/common/RecordProvenance";
import { Badge } from "@/components/ui/Badge";
import { RTA_STATUS_LABEL, RTA_STATUS_TONE } from "@/lib/business/rta-status";
import { formatDate } from "@/lib/format";
import { loadTenantLicense } from "@/lib/auth/license";
import { CLIENTWISE_FLAG } from "@/lib/business/clientwise";
import { kindTotals } from "@/lib/business/line-totals";
import { loadProductLabels } from "@/lib/business/dropdowns-server";
import { ENTRY_STATUS_LABEL, TRANSACTION_TYPE_LABEL, BUSINESS_TYPE_LABEL, type EntryBusinessType, type EntryTransactionType } from "@/lib/business/entry-options";
import { entryPanFor, entryPanShown } from "@/lib/business/entry-pan-server";

export const dynamic = "force-dynamic";

const MANAGE_ROLES = ["owner", "branch_head", "rm", "back_office", "ops"];
const TXN_LABEL: Record<string, string> = { sip: "SIP", sip_topup: "SIP Top-Up", sip_stop: "SIP Stop", other: "Others", lumpsum: "Lumpsum", additional_purchase: "Add'l Purchase", switch: "Switch", stp: "STP", swp: "SWP", redemption: "Redemption" };
const STATUS_TONE: Record<string, string> = { draft: "bg-secondary text-muted-foreground", confirmed: "bg-sky-50 text-sky-700", emailed: "bg-emerald-50 text-emerald-700", cancelled: "bg-rose-50 text-rose-600", rejected: "bg-rose-50 text-rose-600", none: "bg-secondary text-muted-foreground" };

export default async function BusinessEntryDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session.roles.some((r) => MANAGE_ROLES.includes(r))) redirect("/dashboard");
  const { id } = await params;
  const panShown = await entryPanShown(session);

  const data = await withTenant(session.tenantId, async (tx) => {
    const [entry] = await tx
      .select()
      .from(businessEntries)
      .where(and(eq(businessEntries.id, id), eq(businessEntries.tenantId, session.tenantId)))
      .limit(1);
    if (!entry) return null;
    // Same rule as GET /api/business-entries/[id]: an RM opens only their own
    // bookings, and nobody opens one on a client outside their scope.
    const seesAll = can(session.roles, "investor.view.all", session.permissions) || can(session.roles, "reports.business", session.permissions);
    if (!seesAll && entry.rmId !== session.userId) return null;
    if (entry.rmId !== session.userId && !(await isClientVisible(tx, session, entry.investorId))) return null;
    const lines = await tx.select().from(businessEntryLines).where(eq(businessEntryLines.entryId, id)).orderBy(asc(businessEntryLines.sortOrder));
    const rm = entry.rmId ? (await tx.select({ name: users.name }).from(users).where(eq(users.id, entry.rmId)).limit(1))[0] : null;
    let email: string | null = null;
    if (entry.investorId) {
      const [inv] = await tx.select({ email: investors.email }).from(investors).where(eq(investors.id, entry.investorId)).limit(1);
      email = inv?.email ?? null;
    }
    const pan = panShown ? await entryPanFor(tx, session, entry) : null;
    return { entry, lines, rmName: rm?.name ?? null, email, pan, productLabels: await loadProductLabels(tx) };
  });
  if (!data) notFound();

  const { entry, lines } = data;
  // Only a counted entry is checked against the RTA (lib/business/rta-match.ts).
  const rtaChecked = entry.status === "confirmed" || entry.status === "emailed";
  // Kind by kind where the firm's list is per transaction: a stopped SIP is not
  // business, so it is neither added to the total nor in the breakup.
  const byKind = (await loadTenantLicense(session.tenantId)).featureFlags?.[CLIENTWISE_FLAG] === true;
  const totals = byKind ? kindTotals(lines.map((l) => ({ type: l.txnType, amount: l.amount }))) : [];
  const breakup = byKind
    ? lines.filter((l) => l.txnType !== "sip_stop").reduce<Record<string, number>>((m, l) => ({ ...m, [l.assetClass]: (m[l.assetClass] ?? 0) + Number(l.amount) }), {})
    : ((entry.assetBreakup ?? {}) as Record<string, number>);
  const dateStr = new Date(entry.businessDate).toLocaleDateString("en-IN", { day: "2-digit", month: "long", year: "numeric" });

  return (
    <div className="space-y-5 max-w-5xl">
      <Link href="/dashboard/business-entries" className="text-sm text-muted-foreground hover:underline flex items-center gap-1">
        <ChevronLeft className="size-4" /> Back to entries
      </Link>

      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
<PageHeaderCard title={<>{entry.clientName}
            <span className={`chip text-2xs capitalize ${STATUS_TONE[entry.status] ?? ""}`}>{ENTRY_STATUS_LABEL[entry.status] ?? entry.status}</span></>} />
<div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground mt-1">
            <span className="inline-flex items-center gap-1"><Briefcase className="size-3.5" /> {data.productLabels[entry.productType] ?? entry.productType}</span>
            <span className="inline-flex items-center gap-1"><Calendar className="size-3.5" /> {dateStr}</span>
            {data.rmName && <span className="inline-flex items-center gap-1"><User className="size-3.5" /> {data.rmName}</span>}
            {data.pan && <span>PAN: {data.pan}</span>}
            {entry.platform && <span>Platform: {entry.platform}</span>}
            {entry.transactionType && <span>Transaction Type: {TRANSACTION_TYPE_LABEL[entry.transactionType as EntryTransactionType] ?? entry.transactionType}</span>}
            {entry.businessType && <span>Business Type: {BUSINESS_TYPE_LABEL[entry.businessType as EntryBusinessType] ?? entry.businessType}</span>}
            {entry.associateName && <span>Associate: {entry.associateName}</span>}
            {entry.clientBank && <span>Bank: {entry.clientBank}</span>}
            {(entry.chequeNo || entry.chequeDate) && (
              <span>Cheque {entry.chequeNo ?? ""}{entry.chequeDate ? ` · ${formatDate(String(entry.chequeDate))}` : ""}</span>
            )}
          </div>
</div>
        <BusinessEntryActions id={entry.id} status={entry.status} hasEmail={!!data.email} />
        <RecordProvenance
          entityType="business_entry"
          entityId={entry.id}
          createdAt={entry.createdAt}
          updatedAt={entry.updatedAt}
          className="basis-full mt-1"
        />
      </div>

      {/* Summary cards */}
      <div className={byKind ? "grid gap-3" : "grid sm:grid-cols-3 gap-3"}>
        {byKind ? (
          <div className="card-surface flex flex-wrap gap-x-10 gap-y-3 p-4">
            {totals.map((t) => (
              <div key={t.key}>
                <div className="text-xs text-muted-foreground">{t.label}</div>
                <div className="text-xl font-bold mt-1 tabular-nums">{formatINR(t.amount)}</div>
              </div>
            ))}
          </div>
        ) : (
        <div className="card-surface p-4">
          <div className="text-xs text-muted-foreground">Total business</div>
          <div className="text-2xl font-bold mt-1 tabular-nums">{formatINR(Number(entry.totalAmount))}</div>
        </div>
        )}
        <div className="card-surface p-4 sm:col-span-2">
          <div className="text-xs text-muted-foreground mb-2">Asset class breakup</div>
          <div className="flex flex-wrap gap-1.5">
            {ASSET_CLASS_ORDER.filter((k) => (breakup[k] ?? 0) > 0).map((k) => (
              <span key={k} className="chip text-2xs bg-secondary">
                {ASSET_CLASS_LABELS[k as AssetClass]}: <span className="font-semibold ml-1 tabular-nums">{formatINR(breakup[k])}</span>
              </span>
            ))}
            {Number(entry.liquidNet) !== 0 && (
              <span className="chip text-2xs bg-sky-50 text-sky-700">Liquid net: <span className="font-semibold ml-1 tabular-nums">{formatINR(Number(entry.liquidNet))}</span></span>
            )}
          </div>
        </div>
      </div>

      {/* Scheme lines */}
      <div className="card-surface overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground border-b">
            <tr>
              <th className="text-left px-4 py-2 font-medium">Scheme</th>
              <th className="text-left py-2 font-medium">Type</th>
              <th className="text-left py-2 font-medium">Class</th>
              <th className="text-right py-2 font-medium pr-4">Amount</th>
              <th
                className="text-left py-2 font-medium pr-4"
                title="Each mutual-fund line is checked against the RTA feed after every import and each night. Targets count the booking; a line the RTA rejects is taken off as set in Settings → Dashboard thresholds."
              >
                RTA
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className="border-b last:border-0">
                <td className="px-4 py-2.5">
                  <div className="font-medium">{l.schemeName}</div>
                  <div className="text-2xs text-muted-foreground">
                    {l.amcName ? `${l.amcName}` : ""}{l.assetCategory ? `${l.amcName ? " · " : ""}${l.assetCategory}` : ""}
                    {l.fromSchemeName ? `  ·  from ${l.fromSchemeName}` : ""}
                  </div>
                  {(l.folioNo || l.allUnits || l.units != null) && (
                    <div className="text-2xs text-muted-foreground">
                      {[
                        l.folioNo ? `Folio ${l.folioNo}` : null,
                        l.allUnits ? "All units" : l.units != null ? `${Number(l.units)} units` : null,
                      ].filter(Boolean).join("  ·  ")}
                    </div>
                  )}
                  {l.notes && <div className="max-w-md whitespace-pre-line break-words text-2xs text-muted-foreground">Remarks: {l.notes}</div>}
                </td>
                <td className="py-2.5 text-xs">
                  {l.typeLabel || (TXN_LABEL[l.txnType] ?? l.txnType)}{l.frequency ? <span className="text-muted-foreground"> · {l.frequency.replace(/_/g, " ")}</span> : null}
                  {l.sipStartDate && <div className="text-muted-foreground">SIP Start Date {formatDate(l.sipStartDate)}</div>}
                  {l.sipReminderDate && <div className="text-muted-foreground">SIP Reminder Date {formatDate(l.sipReminderDate)}</div>}
                  {l.sipPauseMonths != null && <div className="text-muted-foreground">SIP Pause (Months) {l.sipPauseMonths}</div>}
                  {l.sipPauseDate && <div className="text-muted-foreground">Pause Date {formatDate(l.sipPauseDate)}</div>}
                  {l.sipResumeDate && <div className="text-muted-foreground">Start Date {formatDate(l.sipResumeDate)}</div>}
                  {l.preferredBank && <div className="text-muted-foreground">Bank {l.preferredBank}</div>}
                </td>
                <td className="py-2.5 text-xs capitalize text-muted-foreground">{l.assetClass}</td>
                <td className="py-2.5 text-right tabular-nums font-medium pr-4">{formatINR(Number(l.amount))}</td>
                <td className="py-2.5 pr-4 align-top">
                  {rtaChecked ? (
                    <div className="space-y-0.5">
                      <Badge tone={RTA_STATUS_TONE[l.rtaStatus]} raw>{RTA_STATUS_LABEL[l.rtaStatus]}</Badge>
                      {(l.rtaStatusAt || l.rtaNote) && (
                        <div className="max-w-xs text-2xs text-muted-foreground">
                          {l.rtaStatusAt && l.rtaStatus !== "not_found" ? `${formatDate(l.rtaStatusAt)}. ` : ""}
                          {l.rtaNote}
                        </div>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground" title="Checked against the RTA once the entry is confirmed.">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {entry.notes && (
        <div className="card-surface p-4">
          <div className="text-xs font-medium text-muted-foreground mb-1">Notes</div>
          <p className="text-sm whitespace-pre-wrap">{entry.notes}</p>
        </div>
      )}
      {entry.emailedAt && (
        <p className="text-xs text-muted-foreground">
          Confirmation emailed to the client on {new Date(entry.emailedAt).toLocaleString("en-IN")}.
        </p>
      )}
    </div>
  );
}
