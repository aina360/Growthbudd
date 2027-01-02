"use client";

/**
 * The side panel that opens from a row of the Leads or Clients list: who they
 * are, how to reach them, their tags, the last meeting, their notes and open
 * tasks, without leaving the list. ‹ › walks the rows. The lead and client
 * panels supply their own figures and overview.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, CalendarPlus, ChevronLeft, ChevronRight, Loader2, Mail, MessageSquare, Phone, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { buttonClass } from "@/components/ui/button-class";
import { DateField } from "@/components/ui/DateField";
import { notify } from "@/components/ui/Toast";
import { InlineEmpty } from "@/components/common/EmptyState";
import { RecordNotes } from "@/components/common/RecordNotes";
import { TagsEditor } from "@/components/tags/TagsEditor";
import { WhatsAppChatLink } from "@/components/comms/WhatsAppChatLink";
import { contactLogAttrs } from "@/lib/activities/contact-log";
import { formatDate } from "@/lib/format";
import { recordHref, type ListNavModule } from "@/lib/list-nav/core";
import type { QuickView } from "@/lib/quick-view/load";
import { intlDigits } from "@/lib/phone";

export type QuickViewTab = "overview" | "notes" | "tasks";
export type QuickViewSteps = { position: number; count: number; onPrev?: () => void; onNext?: () => void };

const TABS: { key: QuickViewTab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "notes", label: "Notes" },
  { key: "tasks", label: "Tasks" },
];

const indiaDay = (addDays = 0) =>
  new Date(Date.now() + addDays * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export function QuickViewPanel({
  subject, avatarSrc, chips, figures, overview, startTab = "overview", steps, onClose,
}: {
  subject: { type: ListNavModule; id: string; name: string; phone?: string | null; email?: string | null };
  avatarSrc: string | null;
  chips: ReactNode;
  figures: ReactNode;
  overview: ReactNode;
  startTab?: QuickViewTab;
  steps?: QuickViewSteps;
  onClose: () => void;
}) {
  const router = useRouter();
  const { type, id, name } = subject;
  const noun = type === "lead" ? "lead" : "client";
  const [tab, setTab] = useState<QuickViewTab>(startTab);
  const [view, setView] = useState<QuickView | null>(null);
  const [failed, setFailed] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  // The list behind shows tags too; refresh it once, on the way out.
  const changed = useRef(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch(`/api/quick-view/${type}/${id}`, { cache: "no-store", signal });
      if (!res.ok) throw new Error();
      setView(await res.json());
      setFailed(false);
    } catch {
      if (!signal?.aborted) setFailed(true);
    }
  }, [type, id]);

  useEffect(() => {
    const stop = new AbortController();
    setView(null);
    void load(stop.signal);
    return () => stop.abort();
  }, [load]);

  const close = useCallback(() => {
    if (changed.current) router.refresh();
    onClose();
  }, [onClose, router]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    return () => before?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A box, a date picker or a dialog above the panel takes its own Escape.
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if ((e.target as HTMLElement)?.closest?.("input, textarea, select, [data-floating-popup]")) return;
      if ([...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].some((d) => d !== panel.current)) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const phone = view?.phone ?? subject.phone ?? null;
  const email = view?.email ?? subject.email ?? null;
  const digits = phone?.replace(/[^0-9]/g, "") ?? "";
  const log = contactLogAttrs({ type, id, name });
  const about = `${type === "lead" ? "leadId" : "investorId"}=${id}`;
  const act = "inline-flex items-center gap-1 rounded-lg bg-secondary px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary/80";

  return createPortal(
    <div className="fixed inset-0 z-50 overflow-hidden">
      <div className="absolute inset-0 bg-foreground/40 animate-fade-in" onClick={close} />
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={name}
        className="fixed inset-y-0 right-0 flex w-full max-w-lg flex-col border-l border-border bg-card shadow-2xl outline-none"
      >
        <div className="border-b border-border p-4">
          <div className="flex items-start gap-3">
            <Avatar src={avatarSrc} name={name} size={44} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base font-semibold leading-tight text-foreground">{name}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">{chips}</div>
            </div>
            <div className="flex shrink-0 items-center">
              {steps && steps.count > 1 && (
                <>
                  <button type="button" data-record-prev onClick={steps.onPrev} disabled={!steps.onPrev} className="btn-icon disabled:opacity-30" aria-label={`Previous ${noun}`} title={`Previous ${noun} (K)`}>
                    <ChevronLeft className="size-4" />
                  </button>
                  <span className="text-xs tabular-nums text-muted-foreground">{steps.position}/{steps.count}</span>
                  <button type="button" data-record-next onClick={steps.onNext} disabled={!steps.onNext} className="btn-icon disabled:opacity-30" aria-label={`Next ${noun}`} title={`Next ${noun} (J)`}>
                    <ChevronRight className="size-4" />
                  </button>
                </>
              )}
              <button type="button" onClick={close} className="btn-icon" aria-label="Close"><X className="size-4" /></button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {phone && <a {...log} href={`tel:${phone}`} className={act} title={phone}><Phone className="size-3.5" /> Call</a>}
            {phone && digits && (
              <WhatsAppChatLink
                target={{ type, id, name, phone }}
                fallbackHref={`https://wa.me/${intlDigits(phone)}`}
                fallbackAttrs={log}
                title="WhatsApp"
                className={act}
              >
                <MessageSquare className="size-3.5" /> WhatsApp
              </WhatsAppChatLink>
            )}
            {email && <a {...log} href={`mailto:${email}`} className={act} title={email}><Mail className="size-3.5" /> Email</a>}
            <Link href={`/dashboard/review-meetings/new?${about}`} className={act}><CalendarPlus className="size-3.5" /> Meeting</Link>
          </div>
          {view && (view.canTag || view.tags.length > 0) && (
            <div className="mt-3">
              <TagsEditor subject={type} id={id} tags={view.tags} canEdit={view.canTag} onChanged={() => { changed.current = true; }} />
            </div>
          )}
        </div>

        {figures}

        <div className="flex border-b border-border px-4 text-sm" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`border-b-2 px-3 py-2.5 font-medium transition-colors ${tab === t.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {t.label}{t.key === "tasks" && view && view.openTasks > 0 ? ` (${view.openTasks})` : ""}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm" role="tabpanel">
          {tab === "notes" ? (
            <RecordNotes key={id} subject={{ type, id }} bare focus />
          ) : failed ? (
            <p className="text-muted-foreground">
              Couldn&apos;t load this {noun}. <button type="button" className="text-primary hover:underline" onClick={() => load()}>Try again</button>
            </p>
          ) : !view ? (
            <div className="flex items-center gap-2 py-3 text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading…</div>
          ) : tab === "tasks" ? (
            <PanelTasks key={id} subject={subject} view={view} reload={() => load()} />
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                <Fact label="Last meeting">
                  {view.lastMeeting ? <MeetingLink m={view.lastMeeting} /> : "None recorded"}
                </Fact>
                <Fact label="Next meeting">
                  {view.nextMeeting ? <MeetingLink m={view.nextMeeting} withTime /> : "None scheduled"}
                </Fact>
                <Fact label="Last contact">{view.lastContactAt ? formatDate(view.lastContactAt) : "None recorded"}</Fact>
                <Fact label="Open tasks">
                  {view.openTasks > 0 ? <button type="button" onClick={() => setTab("tasks")} className="font-medium text-primary hover:underline">{view.openTasks}</button> : "None"}
                </Fact>
              </dl>
              {overview}
            </>
          )}
        </div>

        <div className="border-t border-border p-4">
          <Link href={recordHref(type, id)} className={buttonClass("primary", "md", "w-full")}>
            Open {noun} page <ArrowRight className="size-4" />
          </Link>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words font-medium text-foreground">{children}</dd>
    </div>
  );
}

/** One figure of the row of figures under the header. */
export function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 flex-1 px-4 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="truncate text-sm font-semibold tabular-nums text-foreground">{children}</div>
    </div>
  );
}

function MeetingLink({ m, withTime = false }: { m: { id: string; at: string; title: string }; withTime?: boolean }) {
  return (
    <Link href={`/dashboard/review-meetings/${m.id}`} className="hover:underline" title={m.title}>
      {formatDate(m.at, withTime ? "dateTime" : undefined)}
    </Link>
  );
}

function PanelTasks({ subject, view, reload }: { subject: { type: ListNavModule; id: string }; view: QuickView; reload: () => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState(() => indiaDay(1));
  const [busy, setBusy] = useState(false);

  async function add() {
    const text = title.trim();
    if (text.length < 2 || busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({
          title: text,
          subjectType: subject.type,
          subjectId: subject.id,
          ...(subject.type === "lead" ? { relatedLeadId: subject.id } : { relatedInvestorId: subject.id }),
          ...(due ? { dueAt: `${due}T10:00:00+05:30` } : {}),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? `Not saved (${res.status})`);
      setTitle("");
      notify.success("Task added");
      await reload();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Not saved", "Task not saved");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {view.canAddTask && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} placeholder="New task for me" aria-label="New task" className="input-base w-full text-sm" />
          <div className="flex items-center gap-2">
            <DateField value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" className="flex-1" />
            <Button type="submit" variant="primary" size="sm" disabled={busy || title.trim().length < 2}>{busy ? "Adding…" : "Add task"}</Button>
          </div>
        </form>
      )}
      {view.tasks.length === 0 ? (
        <InlineEmpty message="No open tasks." />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {view.tasks.map((t) => (
            <li key={t.id} className="px-3 py-2.5">
              <Link href={`/dashboard/tasks/${t.id}`} className="font-medium text-foreground hover:underline">{t.title}</Link>
              <div className={`text-xs ${t.overdue ? "text-destructive" : "text-muted-foreground"}`}>
                {t.dueAt ? `${t.overdue ? "Overdue since" : "Due"} ${formatDate(t.dueAt)}` : "No due date"}
                {t.assignee ? <span className="text-muted-foreground"> · {t.assignee}</span> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {view.openTasks > view.tasks.length && <p className="text-xs text-muted-foreground">{view.openTasks - view.tasks.length} more on the full page.</p>}
    </div>
  );
}
