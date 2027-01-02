"use client";

/**
 * MeetingsBulkTable — the review-meetings "Upcoming" and "Past" lists rendered
 * through the generic BulkTable so rows can be selected and bulk-acted (set
 * status / reassign RM). Per-row cancel is a dedicated icon; the "Upcoming"
 * block is collapsed by default and only appears when there ARE upcoming
 * meetings. The filter/search/columns/view toolbar is injected into the Past
 * table header.
 */

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calendar, ChevronDown, CalendarX } from "lucide-react";
import { formatDate, formatRelative } from "@/lib/utils";
import { BulkTable, type BulkColumn, type BulkAction } from "@/components/common/BulkTable";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Pager } from "@/components/common/Pager";
import { useToast } from "@/components/ui/Toast";
import { RowActions } from "@/components/common/RowActions";
import { MEETING_STATUS_CHOICES, statusOptions } from "@/lib/review-meetings/status-choices";

/** Upcoming and Past share one choice; the page reads it with the same list key and default. */
const MEETING_ROWS = { list: "meetings", fallback: 25 };

const TYPE_LABEL: Record<string, string> = {
  portfolio_review: "Portfolio Review", goal_review: "Goal Review", new_investment_discussion: "New Investment",
  service_discussion: "Service Discussion", family_review: "Family Review", complaint_discussion: "Complaint Discussion",
  discovery_call: "Discovery Call", new_client_kickoff: "Client Kickoff", product_demo: "Product Demo",
  sales_pitch: "Sales Pitch", follow_up_call: "Follow-up Call", follow_up_visit: "Follow-up Visit", other: "Other",
};
const CATEGORY_LABEL: Record<string, string> = { review: "Review", new: "New", follow_up: "Follow-up" };
const CATEGORY_TONE: Record<string, string> = {
  review: "bg-brand-cyan-light text-brand-cyan-deep", new: "bg-violet-50 text-violet-700", follow_up: "bg-amber-50 text-amber-700",
};
const MODE_LABEL: Record<string, string> = { office: "Office", client_place: "Client Place", online: "Online", phone: "Phone" };
const MODE_TONE: Record<string, string> = {
  office: "bg-blue-50 text-blue-700", client_place: "bg-purple-50 text-purple-700", online: "bg-cyan-50 text-cyan-700", phone: "bg-amber-50 text-amber-700",
};
const STATUS_TONE: Record<string, string> = {
  scheduled: "bg-blue-50 text-blue-700", confirmed: "bg-cyan-50 text-cyan-700", in_progress: "bg-amber-50 text-amber-700",
  completed: "bg-emerald-50 text-emerald-700", rescheduled: "bg-secondary text-foreground", cancelled: "bg-secondary text-foreground", no_show: "bg-rose-50 text-rose-700",
};

type Row = Record<string, any> & { id: string };

const RELATION: Record<"lead" | "investor" | "other", { label: string; cls: string }> = {
  other: { label: "Other", cls: "bg-secondary text-muted-foreground border-border" },
  lead: { label: "Lead", cls: "bg-violet-50 text-violet-700 border-violet-200" },
  investor: { label: "Client", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
};

// Client column — name + relation badge (no avatar).
const clientCell = (m: Row) => {
  const isLead = m.party_kind === "lead";
  const pk = m.party_kind as keyof typeof RELATION | null | undefined;
  const rel = pk ? RELATION[pk] : null;
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5">
        {pk === "other" ? (
          // Not a client or a lead: there is no record to open.
          <span className="font-medium truncate">{m.party_name}</span>
        ) : m.party_name ? (
          <Link
            href={isLead ? `/dashboard/leads/${m.lead_id}` : `/dashboard/investors/${m.investor_id}`}
            title={isLead ? "Open this lead" : "Open this client"}
            className="font-medium text-primary hover:underline truncate"
          >
            {m.party_name}
          </Link>
        ) : null}
        {rel ? (
          <span className={`shrink-0 text-2xs font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded border ${rel.cls}`}>{rel.label}</span>
        ) : (
          <span className="shrink-0 text-2xs font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded border bg-secondary text-muted-foreground border-border">Unlinked</span>
        )}
      </div>
      {m.family_name ? (
        <div className="text-2xs text-muted-foreground truncate">Family: {m.family_name}</div>
      ) : m.party_kind === "investor" && m.segment_tag ? (
        <div className="text-2xs text-muted-foreground truncate">{m.segment_tag}</div>
      ) : null}
    </div>
  );
};

// Anywhere on a row opens the meeting; the client / lead name is its own link
// (in the brand colour, so it reads as a different destination) and BulkTable
// leaves clicks on links, buttons and the checkbox alone.
const meetingHref = (m: Row) => `/dashboard/review-meetings/${m.id}`;

const CANCELLABLE = new Set(["scheduled", "confirmed", "in_progress", "rescheduled"]);

/** Per-row cancel — the single-meeting DELETE, which cancels the meeting and its T-1 reminder. */
function CancelMeetingButton({ id, disabled }: { id: string; disabled?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  if (disabled) return <span className="inline-block w-7" aria-hidden />;
  async function doCancel() {
    setBusy(true);
    try {
      const res = await fetch(`/api/review-meetings/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast.success("Meeting cancelled");
      setConfirm(false);
      router.refresh();
    } catch {
      toast.error("Couldn't cancel the meeting");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setConfirm(true); }}
        className="rounded-md p-1.5 text-muted-foreground hover:text-rose-600 hover:bg-rose-50"
        title="Cancel meeting"
        aria-label="Cancel meeting"
        data-no-row-nav
      >
        <CalendarX className="size-4" />
      </button>
      <ConfirmDialog
        open={confirm}
        title="Cancel this meeting?"
        message="The meeting will be marked cancelled."
        confirmLabel="Cancel meeting"
        cancelLabel="Keep"
        tone="danger"
        busy={busy}
        onConfirm={doCancel}
        onCancel={() => setConfirm(false)}
      />
    </>
  );
}

function actionsFor(rmOptions: { value: string; label: string }[]): BulkAction[] {
  return [
    { kind: "status", label: "Set status", options: statusOptions(MEETING_STATUS_CHOICES) },
    ...(rmOptions.length ? [{ kind: "assign", label: "Reassign RM", options: rmOptions } as BulkAction] : []),
    { kind: "delete" },
  ];
}

const cancelColumn: BulkColumn<Row> = {
  key: "cancel", header: "", thClass: "text-right py-2 w-28", tdClass: "py-2.5 pr-3 text-right whitespace-nowrap",
  // Cancel a meeting that was called off; Delete (in the ⋯ menu) removes it for good.
  render: (m) => (
    <span className="inline-flex items-center justify-end gap-0.5">
      <CancelMeetingButton id={m.id} disabled={!CANCELLABLE.has(m.status)} />
      <RowActions
        itemLabel="meeting"
        items={[{ label: "Clone", href: `/dashboard/review-meetings/new?clone=${m.id}` }]}
        deleteUrl={`/api/review-meetings/${m.id}/purge`}
        permanent
        confirmNote="Its notes and action items go with it; tasks already made from the action items stay."
      />
    </span>
  ),
};

/** A column the person added from the field list: plain text from `row.extra`. */
function extraColumn(key: string, label: string): BulkColumn<Row> {
  return {
    key: `x:${key}`, colKey: `x:${key}`, header: label,
    thClass: "text-left py-2 font-medium whitespace-nowrap",
    tdClass: "py-3 text-xs whitespace-nowrap",
    render: (m) => {
      const v = m.extra?.[key];
      return v ? v : <span className="text-muted-foreground">—</span>;
    },
  };
}

/** Built-in columns + added ones in the saved order, with the cancel / delete slot last. */
function arrangeColumns(defs: BulkColumn<Row>[], colOrder: string[] | undefined, extraCols: { key: string; label: string }[]): BulkColumn<Row>[] {
  const all = new Map<string, BulkColumn<Row>>(defs.map((c) => [c.key, c]));
  for (const e of extraCols) all.set(`x:${e.key}`, extraColumn(e.key, e.label));
  const keys: string[] = [];
  for (const k of colOrder ?? []) if (all.has(k) && !keys.includes(k)) keys.push(k);
  for (const k of all.keys()) if (!keys.includes(k)) keys.push(k);
  return [...keys.map((k) => all.get(k)!), cancelColumn];
}

export function MeetingsBulkTable({
  upcoming,
  past,
  upcomingTotal,
  pastTotal,
  upcomingPage,
  pastPage,
  pageSize,
  rmOptions,
  toolbar,
  colOrder,
  extraCols = [],
}: {
  /** One page of each list; the totals count every meeting the filters match. */
  upcoming: Row[];
  past: Row[];
  upcomingTotal: number;
  pastTotal: number;
  upcomingPage: number;
  pastPage: number;
  pageSize: number;
  rmOptions: { value: string; label: string }[];
  /** Column keys in the person's order (built-ins, then `x:<field>` added ones); see lib/list-columns. */
  colOrder?: string[];
  /** The fields the person added; each row carries its values in `row.extra[key]`. */
  extraCols?: { key: string; label: string }[];
  /** Search + filter + columns + view controls, rendered in the Past table header. */
  toolbar?: ReactNode;
}) {
  const actions = actionsFor(rmOptions);
  const [upcomingOpen, setUpcomingOpen] = useState(false); // collapsed by default

  const rmColumn: BulkColumn<Row> = { key: "rm", colKey: "rm", header: "RM", tdClass: "py-3 text-xs", render: (m) => m.rm_name ?? "" };

  const upcomingDefs: BulkColumn<Row>[] = [
    {
      key: "date", colKey: "date", header: "Date", tdClass: "px-4 py-3 whitespace-nowrap",
      render: (m) => (
        <>
          <Link href={`/dashboard/review-meetings/${m.id}`} className="font-medium tabular-nums hover:underline">
            {formatDate(new Date(m.meeting_date), "dateTime")}
          </Link>
          <div className="text-2xs text-muted-foreground">
            in {Math.ceil((new Date(m.meeting_date).getTime() - Date.now()) / (24 * 60 * 60 * 1000))} day(s)
          </div>
        </>
      ),
    },
    { key: "client", colKey: "client", header: "Client", tdClass: "py-3", render: clientCell },
    {
      key: "category", colKey: "category", header: "Category", tdClass: "py-3",
      render: (m) => (
        <>
          <span className={`chip text-2xs ${CATEGORY_TONE[m.category ?? "review"] ?? ""}`}>{CATEGORY_LABEL[m.category ?? "review"] ?? m.category}</span>
          {m.parent_meeting_id && <div className="text-2xs text-muted-foreground mt-0.5">↳ follow-up</div>}
        </>
      ),
    },
    {
      key: "agenda", colKey: "agenda", header: "Agenda", tdClass: "py-3 text-xs",
      render: (m) =>
        m.subject ? (
          <>
            <div className="font-medium max-w-[220px] truncate">{m.subject}</div>
            <div className="text-2xs text-muted-foreground">{TYPE_LABEL[m.meeting_type] ?? m.meeting_type}</div>
          </>
        ) : (
          TYPE_LABEL[m.meeting_type] ?? m.meeting_type
        ),
    },
    { key: "mode", colKey: "mode", header: "Mode", tdClass: "py-3", render: (m) => <span className={`chip ${MODE_TONE[m.meeting_mode] ?? ""}`}>{MODE_LABEL[m.meeting_mode] ?? m.meeting_mode}</span> },
    rmColumn,
    { key: "status", colKey: "status", header: "Status", thClass: "text-left py-2 font-medium", tdClass: "py-3", render: (m) => <span className={`chip capitalize ${STATUS_TONE[m.status] ?? ""}`}>{String(m.status).replace(/_/g, " ")}</span> },
  ];

  const pastDefs: BulkColumn<Row>[] = [
    {
      key: "date", colKey: "date", header: "Date", tdClass: "px-4 py-3 text-xs tabular-nums whitespace-nowrap",
      render: (m) => (
        <>
          <Link href={`/dashboard/review-meetings/${m.id}`} className="font-medium hover:underline">{formatDate(m.meeting_date)}</Link>
          <div className="text-2xs text-muted-foreground">{formatRelative(m.meeting_date)}</div>
        </>
      ),
    },
    { key: "client", colKey: "client", header: "Client", tdClass: "py-3", render: clientCell },
    {
      // The same column as the upcoming list's "Agenda" (one entry in the column menu).
      key: "agenda", colKey: "agenda", header: "Type", tdClass: "py-3 text-xs",
      render: (m) =>
        m.subject ? (
          <>
            <div className="font-medium max-w-[220px] truncate">{m.subject}</div>
            <div className="text-2xs text-muted-foreground">{TYPE_LABEL[m.meeting_type] ?? m.meeting_type}</div>
          </>
        ) : (
          TYPE_LABEL[m.meeting_type] ?? m.meeting_type
        ),
    },
    rmColumn,
    { key: "status", colKey: "status", header: "Status", tdClass: "py-3", render: (m) => <span className={`chip capitalize ${STATUS_TONE[m.status] ?? ""}`}>{String(m.status).replace(/_/g, " ")}</span> },
    {
      key: "actions", colKey: "actions", header: "Action items", thClass: "text-right py-2 font-medium", tdClass: "py-3 text-right tabular-nums",
      render: (m) => (m.action_count > 0 ? <span className={m.follow_up_task_created === "true" ? "text-emerald-600" : "text-amber-600"}>{m.action_count}</span> : ""),
    },
    { key: "attach", colKey: "attach", header: "Attachments", thClass: "text-right py-2 font-medium", tdClass: "py-3 text-right tabular-nums text-muted-foreground", render: (m) => (m.attach_count > 0 ? m.attach_count : "") },
    {
      key: "notes", colKey: "notes", header: "Notes", thClass: "text-left py-2 font-medium", tdClass: "py-3 text-xs text-muted-foreground max-w-[260px] truncate",
      render: (m) =>
        m.meeting_notes
          ? m.meeting_notes
          : m.status === "completed"
            ? null
            : <span className="italic">No notes yet</span>,
    },
  ];

  // The person's column order, then the fields they added; the cancel / delete
  // slot stays last. A key a table does not draw is simply skipped there.
  const upcomingCols = arrangeColumns(upcomingDefs, colOrder, extraCols);
  const pastCols = arrangeColumns(pastDefs, colOrder, extraCols);

  return (
    <div className="space-y-6">
      {/* Upcoming — only shown when there ARE upcoming meetings; collapsed by default. */}
      {upcomingTotal > 0 && (
        <div className="card-surface overflow-hidden">
          <button
            type="button"
            onClick={() => setUpcomingOpen((o) => !o)}
            aria-expanded={upcomingOpen}
            className={`w-full px-4 py-2.5 font-semibold flex items-center justify-between hover:bg-secondary/30 transition-colors ${upcomingOpen ? "border-b border-border" : ""}`}
          >
            <span className="flex items-center gap-2">
              <Calendar className="size-4 text-muted-foreground" /> Upcoming meetings
              <span className="chip bg-secondary text-muted-foreground text-2xs">{upcomingTotal}</span>
            </span>
            <ChevronDown className={`size-4 text-muted-foreground transition-transform duration-300 ${upcomingOpen ? "" : "-rotate-90"}`} />
          </button>
          <div className={`grid transition-[grid-template-rows] duration-300 ease-in-out ${upcomingOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
            <div className="overflow-hidden">
              <BulkTable key={`upcoming-${upcomingPage}`} rows={upcoming} columns={upcomingCols} endpoint="/api/review-meetings/bulk" actions={actions} itemLabel="meeting" rowHref={meetingHref} tableKey="meetings-upcoming" />
              <div className="px-4 pb-3">
                <Pager param="upage" page={upcomingPage} totalPages={Math.max(1, Math.ceil(upcomingTotal / pageSize))} total={upcomingTotal} pageSize={pageSize} rows={MEETING_ROWS} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Past — the toolbar (search + filters + columns + view) lives in its header. */}
      <div className="card-surface">
        <div className="border-b border-border px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap">
          <span className="font-semibold whitespace-nowrap">Past meetings ({pastTotal})</span>
          {toolbar && <div className="flex-1 min-w-[260px] flex justify-end">{toolbar}</div>}
        </div>
        {pastTotal === 0 ? (
          /* "No past meetings match." was shown for BOTH an empty book and a
             filtered-out list, so a firm with no meetings at all was told its
             filter matched nothing and given no way forward. Split the two. */
          <div className="p-12 text-center">
            <Calendar className="size-8 mx-auto text-muted-foreground/50" />
            {upcomingTotal === 0 ? (
              <>
                <div className="mt-3 font-semibold">No meetings yet</div>
                <p className="mt-1 text-sm text-muted-foreground max-w-sm mx-auto leading-relaxed">
                  Portfolio reviews you schedule show up here — with the prep pack
                  beforehand and whatever you agreed recorded afterwards.
                </p>
                <p className="mt-3 text-2xs text-muted-foreground">
                  Use <span className="font-semibold text-foreground">Add Meeting</span> above to schedule the first one.
                </p>
              </>
            ) : (
              <>
                <div className="mt-3 font-semibold">Nothing completed yet</div>
                <p className="mt-1 text-sm text-muted-foreground max-w-sm mx-auto leading-relaxed">
                  {upcomingTotal} {upcomingTotal === 1 ? "meeting is" : "meetings are"} scheduled.
                  Once you mark one done it moves here, with its notes.
                </p>
              </>
            )}
          </div>
        ) : (
          <>
            <BulkTable key={`past-${pastPage}`} rows={past} columns={pastCols} endpoint="/api/review-meetings/bulk" actions={actions} itemLabel="meeting" scrollBody rowHref={meetingHref} tableKey="meetings-upcoming" />
            <div className="px-4 pb-3 border-t border-border">
              <Pager param="ppage" page={pastPage} totalPages={Math.max(1, Math.ceil(pastTotal / pageSize))} total={pastTotal} pageSize={pageSize} rows={MEETING_ROWS} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
