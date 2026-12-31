"use client";

/** The RFQ page's three views: a list, a board by step, and how each insurer answers. */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CalendarClock, FileText, Mail, Pencil, Scale, ShieldCheck, Trash2 } from "lucide-react";
import { OpenDocButton } from "@/components/common/SecureLinkButtons";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmProvider";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { SelectField } from "@/components/ui/SelectField";
import { notify } from "@/components/ui/Toast";
import { formatDate, formatMoneyFull } from "@/lib/format";
import { NATURES, typeLabel } from "@/lib/insurance/rfq/core";
import { PRIORITIES } from "@/lib/insurance/rfq/form";
import { columnOf, COLUMNS, dueState, type ColumnKey, type InsurerRow, type RfqRow } from "@/lib/insurance/rfq/list-core";
import { cn } from "@/lib/utils";

const TONE: Record<ColumnKey, BadgeTone> = { draft: "neutral", sent: "info", replies: "warning", shared: "info", policy: "warning", won: "success", lost: "neutral" };
const nature = (k: string) => NATURES.find(([n]) => n === k)?.[1] ?? k;
const answered = (r: RfqRow) => r.quotes.filter((q) => q.status !== "awaited").length;
const lowest = (r: RfqRow) => { const p = r.quotes.filter((q) => q.status === "quoted" && q.premium).map((q) => q.premium!); return p.length ? Math.min(...p) : null; };
const href = (r: RfqRow) => `/dashboard/opportunities/${r.opportunityId}`;

function Due({ r, today }: { r: RfqRow; today: string }) {
  const s = dueState(r, today);
  if (!s || !r.quoteDueOn) return null;
  return (
    <span className={cn("inline-flex items-center gap-1 tabular-nums", s === "overdue" && "font-medium text-destructive", s === "today" && "font-medium text-warning-foreground")}>
      <CalendarClock className="size-3" aria-hidden /> {s === "today" ? "Due today" : s === "overdue" ? `Overdue, ${formatDate(r.quoteDueOn)}` : formatDate(r.quoteDueOn)}
    </span>
  );
}

const PRIORITY_TONE: Record<string, BadgeTone> = { high: "danger", medium: "neutral", low: "neutral" };
const priorityLabel = (r: RfqRow) => PRIORITIES.find(([k]) => k === (r.priority ?? "medium"))![1];
const hasQuotes = (r: RfqRow) => r.quotes.some((q) => q.status === "quoted");

async function send(r: RfqRow, method: "POST" | "DELETE", path: string, body?: unknown): Promise<boolean> {
  const res = await fetch(`/api/opportunities/${r.opportunityId}/${path}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) }).catch(() => null);
  if (res?.ok) return true;
  notify.error((await res?.json().catch(() => null))?.error ?? "Could not save");
  return false;
}

/** WCA's icons, in its order: the RFQ's PDF, mail the insurers, the comparison, the policy, edit, delete. */
function RowActions({ r, canWork }: { r: RfqRow; canWork: boolean }) {
  const router = useRouter(), confirm = useConfirm();
  const pdf = `/api/opportunities/${r.opportunityId}/rfq/pdf`, work = canWork && r.status === "open";
  async function remove() {
    if (!(await confirm({ title: `Delete ${r.rfqNo}?`, message: `The request for ${r.client} and the quotes on it are removed. The opportunity and the client's documents stay.`, confirmLabel: "Delete", tone: "danger" }))) return;
    if (await send(r, "DELETE", "rfq")) { notify.success(`${r.rfqNo} deleted`); router.refresh(); }
  }
  return (
    <div className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
      <OpenDocButton url={`${pdf}?kind=request`} className="btn-icon" title="RFQ PDF" ariaLabel={`${r.rfqNo} PDF`}><FileText className="size-4" /></OpenDocButton>
      {work && r.quotes.length > 0 && <Link href={`${href(r)}?send=1`} className="btn-icon" title="Email insurers" aria-label={`Email insurers for ${r.rfqNo}`}><Mail className="size-4" /></Link>}
      {hasQuotes(r) && <OpenDocButton url={pdf} className="btn-icon" title="Comparison PDF" ariaLabel={`Comparison for ${r.rfqNo}`}><Scale className="size-4" /></OpenDocButton>}
      {r.policyId && <Link href={`/dashboard/insurance/${r.policyId}`} className="btn-icon" title="Open policy" aria-label={`Open the policy of ${r.rfqNo}`}><ShieldCheck className="size-4" /></Link>}
      {work && <Link href={`/dashboard/insurance/rfq/${r.opportunityId}`} className="btn-icon" title="Edit" aria-label={`Edit ${r.rfqNo}`}><Pencil className="size-4" /></Link>}
      {work && <button type="button" className="btn-icon" title="Delete" aria-label={`Delete ${r.rfqNo}`} onClick={remove}><Trash2 className="size-4" /></button>}
    </div>
  );
}

export function RfqTable({ rows, today, canWork }: { rows: RfqRow[]; today: string; canWork: boolean }) {
  const router = useRouter();
  const columns: Column<RfqRow>[] = [
    { key: "no", header: "RFQ no.", cell: (r) => <Link href={href(r)} className="whitespace-nowrap font-medium tabular-nums text-primary hover:underline" onClick={(e) => e.stopPropagation()}>{r.rfqNo}</Link> },
    { key: "client", header: "Client", cell: (r) => <><span className="font-medium text-foreground">{r.client}</span>{r.ownerName && <span className="block text-xs text-muted-foreground">{r.ownerName}</span>}</> },
    { key: "type", header: "Category", cell: (r) => typeLabel(r.policyType) },
    { key: "risk", header: "Product / risk", hideWhenEmpty: true, hideOnMobile: true, cell: (r) => r.risk },
    { key: "nature", header: "Nature", cell: (r) => <>{nature(r.nature)}{r.oldPolicyNumber && <span className="block text-xs text-muted-foreground">{r.oldPolicyNumber}</span>}</> },
    { key: "wanted", header: "Req. IDV / SI", align: "right", hideWhenEmpty: true, hideOnMobile: true, cell: (r) => (r.wanted ? <span className="tabular-nums">{formatMoneyFull(r.wanted)}</span> : null) },
    { key: "replies", header: "Responses", align: "right", cell: (r) => { const p = lowest(r); return <span className="tabular-nums">{answered(r)}/{r.quotes.length}{p && <span className="block text-xs text-muted-foreground">{formatMoneyFull(p)}</span>}</span>; } },
    { key: "priority", header: "Priority", hideOnMobile: true, cell: (r) => <Badge tone={PRIORITY_TONE[r.priority ?? "medium"]} raw>{priorityLabel(r)}</Badge> },
    { key: "due", header: "Due to client", hideWhenEmpty: true, cell: (r) => (dueState(r, today) ? <Due r={r} today={today} /> : null) },
    { key: "step", header: "Status", cell: (r) => { const c = columnOf(r); return <Badge tone={TONE[c]} raw>{r.later && r.status === "open" ? "Later" : COLUMNS.find((x) => x.key === c)!.label}</Badge>; } },
    { key: "act", header: "Action", align: "right", cell: (r) => <RowActions r={r} canWork={canWork} /> },
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(r) => r.opportunityId} onRowClick={(r) => router.push(href(r))} caption="Requests for quotation" empty={<p className="dash-empty">No RFQ matches these filters.</p>} />;
}

/** What dropping a card on a column does. Anything else needs details, so the request is opened for it. */
const MOVES: Partial<Record<ColumnKey, { from: ColumnKey[]; done: string }>> = {
  sent: { from: ["draft"], done: "Marked as sent to the insurers" }, shared: { from: ["replies"], done: "Marked as sent to the client" }, lost: { from: ["draft", "sent", "replies", "shared", "policy"], done: "Closed as lost" },
};
const LOST = ["Premium too high", "Bought directly from the insurer", "Went with another broker", "Cover not suitable", "Deferred, not buying now", "Vehicle or risk sold", "No response from client", "Other"];

export function RfqBoard({ rows, today, status, canWork }: { rows: RfqRow[]; today: string; status: string | undefined; canWork: boolean }) {
  const router = useRouter();
  const [held, setHeld] = useState<RfqRow | null>(null);
  const [over, setOver] = useState<ColumnKey | null>(null);
  const [losing, setLosing] = useState<RfqRow | null>(null);
  const columns = COLUMNS.filter((c) => (c.key === "won" || c.key === "lost" ? status === c.key || status === "all" || (c.key === "lost" && canWork && !status) : status !== "won" && status !== "lost"));
  const takes = (key: ColumnKey) => !!held && !!MOVES[key]?.from.includes(columnOf(held));

  async function drop(key: ColumnKey) {
    const r = held;
    setHeld(null); setOver(null);
    if (!r || columnOf(r) === key) return;
    if (!MOVES[key]?.from.includes(columnOf(r))) return notify.error("Open the RFQ to move it there.");
    if (key === "lost") return setLosing(r);
    if (await send(r, "POST", "rfq", { do: key === "sent" ? "askedAll" : "shared" })) { notify.success(MOVES[key]!.done); router.refresh(); }
  }

  return (
    <div className="overflow-x-auto pb-2">
      <div className="flex min-w-max gap-3">
        {columns.map((col) => {
          const items = rows.filter((r) => columnOf(r) === col.key);
          return (
            <section
              key={col.key} aria-label={col.label}
              className={cn("flex w-64 shrink-0 flex-col rounded-xl bg-secondary/50 p-2 transition-colors", over === col.key && takes(col.key) && "bg-primary/10 ring-1 ring-primary/40", held && !takes(col.key) && columnOf(held) !== col.key && "opacity-60")}
              onDragOver={(e) => { if (held) { e.preventDefault(); setOver(col.key); } }} onDragLeave={() => setOver(null)} onDrop={(e) => { e.preventDefault(); void drop(col.key); }}
            >
              <header className="flex items-baseline justify-between gap-2 px-1.5 pb-2 pt-1">
                <h3 className="text-sm font-semibold text-foreground">{col.label}</h3>
                <span className="text-xs tabular-nums text-muted-foreground">{items.length}</span>
              </header>
              <ol className="flex flex-col gap-2">
                {items.length === 0 && <li className="dash-empty px-2 py-3 text-xs">Nothing here</li>}
                {items.map((r) => {
                  const low = lowest(r);
                  return (
                    <li key={r.opportunityId} draggable={canWork && r.status === "open"} onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; setHeld(r); }} onDragEnd={() => { setHeld(null); setOver(null); }}
                      className={cn("rounded-lg border border-border/70 bg-card shadow-sm transition-colors hover:border-primary/40", canWork && r.status === "open" && "cursor-grab", held === r && "opacity-50")}>
                      <Link href={href(r)} draggable={false} className="block p-3 pb-1.5 text-sm">
                        <div className="flex items-start justify-between gap-2">
                          <span className="truncate font-medium text-foreground">{r.client}</span>
                          {r.priority === "high" && <Badge tone="danger" raw>High</Badge>}
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="truncate">{typeLabel(r.policyType)}{r.nature !== "new" ? `, ${nature(r.nature).toLowerCase()}` : ""}</span>
                          {low && <span className="shrink-0 font-semibold tabular-nums text-foreground">{formatMoneyFull(low)}</span>}
                        </div>
                        {r.risk && <div className="mt-0.5 truncate text-xs text-muted-foreground">{r.risk}</div>}
                        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
                          <span className="tabular-nums">{r.rfqNo}</span>
                          <span className="tabular-nums">{answered(r)}/{r.quotes.length} replied</span>
                          <Due r={r} today={today} />
                          {r.later && r.status === "open" && <span>Later</span>}
                          {r.status === "lost" && r.lostReason && <span className="truncate">{r.lostReason}</span>}
                          {r.ownerName && <span className="ml-auto truncate">{r.ownerName}</span>}
                        </div>
                      </Link>
                      <div className="border-t border-border/60 px-1.5 py-0.5"><RowActions r={r} canWork={canWork} /></div>
                    </li>
                  );
                })}
              </ol>
            </section>
          );
        })}
      </div>
      {losing && <LostDialog r={losing} onClose={() => setLosing(null)} onDone={() => { setLosing(null); router.refresh(); }} />}
    </div>
  );
}

function LostDialog({ r, onClose, onDone }: { r: RfqRow; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const said = reason === "Other" ? other.trim() : reason;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Close {r.rfqNo} as lost</DialogTitle><DialogDescription>{r.client}</DialogDescription></DialogHeader>
        <div className="mt-4 space-y-3">
          <Field label="Why" required>
            {(id, d) => <SelectField id={id} aria-describedby={d} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full"><option value="">Choose</option>{LOST.map((x) => <option key={x} value={x}>{x}</option>)}</SelectField>}
          </Field>
          {reason === "Other" && <Field label="Reason" required>{(id, d) => <input id={id} aria-describedby={d} className="input-base" maxLength={300} value={other} onChange={(e) => setOther(e.target.value)} />}</Field>}
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!said} onClick={async () => {
            setBusy(true);
            const ok = await send(r, "POST", "advance", { to: "lost", lostReason: said });
            setBusy(false);
            if (ok) { notify.success(MOVES.lost!.done); onDone(); }
          }}>Close as lost</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function InsurerTable({ rows }: { rows: InsurerRow[] }) {
  const n = (key: "asked" | "waiting" | "quoted" | "declined" | "chosen", header: string): Column<InsurerRow> => ({ key, header, align: "right", cell: (r) => <span className="tabular-nums">{r[key]}</span> });
  return (
    <DataTable
      rows={rows} rowKey={(r) => r.insurer} caption="How each insurer answers"
      columns={[
        { key: "insurer", header: "Insurer", cell: (r) => <span className="font-medium text-foreground">{r.insurer}</span> },
        n("asked", "Asked"), n("waiting", "Waiting"), n("quoted", "Quoted"), n("declined", "Declined"),
        { key: "days", header: "Average days to reply", align: "right", cell: (r) => (r.days == null ? null : <span className="tabular-nums">{r.days}</span>) },
        n("chosen", "Chosen by client"),
      ]}
      empty={<p className="dash-empty">No insurer has been asked yet.</p>}
    />
  );
}
