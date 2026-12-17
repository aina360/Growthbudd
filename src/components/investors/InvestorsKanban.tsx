"use client";

/**
 * Drag-and-drop Kanban for the Clients (Investors) pipeline.
 *
 * Mirrors the leads Kanban pattern but groups by **client-phase** blueprint
 * stages only (orders 11-30 of the SOP):
 *
 *   Request Documents → Documents Pending → Documents Received →
 *   KYC Validated / Registered / Pending → Modify/Physical/Online KYC →
 *   UCC Create → UCC Activated → Mandate Create → Mandate Activated/Reject →
 *   Make Transaction → Transaction Successful/Failed → Family Mapping →
 *   Update Information → Active Client
 *
 * Cards represent a client. Dragging a card to another column calls
 * /api/leads/[leadId]/blueprint/advance — the lead's blueprint is the
 * source of truth even for client-phase stages because the same
 * instance carries through conversion.
 *
 * Direct-import clients (no source lead) sit in the "Active Client"
 * column and are not draggable since they don't have a real blueprint
 * instance behind them.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  DragOverlay,
  type DragStartEvent,
  type DragEndEvent,
} from "@dnd-kit/core";
import { Loader2 } from "lucide-react";
import { formatINR, formatRelative } from "@/lib/utils";
import { TONE_STYLES } from "@/components/leads/LeadsKanban";
import { WCFW_CLIENT_BOARD, WCFW_FROM_BEFORE, WCFW_STAGE_NAMES, wcfwClientBoardColumn, wcfwStageDisplay } from "@/lib/blueprints/wcfw-flow";

export type InvestorRow = {
  investor: {
    id: string;
    name: string;
    pan: string;
    segmentTag: string | null;
    serviceTier: string | null;
    aum: string | null;
    activeSipAmount: string | null;
    kycStatus: string | null;
    status: string;
    updatedAt: any;
  };
  /** Source lead id — null for direct-import investors. */
  leadId: string | null;
  /** The client's relationship manager, for the card's footer. */
  rmName?: string | null;
  /** Current blueprint stage key (client-phase). Defaults to "add_in_review_sheet" for direct imports. */
  stageKey: string;
};

export type Stage = {
  key: string;
  label: string;
  tone: string;
};

export const CLIENT_PHASE_STAGES: Stage[] = [
  { key: "request_documents", label: "Request Documents", tone: "blue" },
  { key: "documents_pending", label: "Documents Pending", tone: "amber" },
  { key: "documents_received", label: "Documents Received", tone: "cyan" },
  { key: "kyc_validated", label: "KYC Validated", tone: "violet" },
  { key: "kyc_registered", label: "KYC Registered", tone: "violet" },
  { key: "kyc_pending", label: "KYC Pending", tone: "amber" },
  { key: "modify_kyc", label: "Modify KYC", tone: "amber" },
  { key: "physical_kyc", label: "Physical KYC", tone: "violet" },
  { key: "online_kyc", label: "Online KYC", tone: "violet" },
  { key: "ucc_create", label: "UCC Create", tone: "indigo" },
  { key: "ucc_activated", label: "UCC Activated", tone: "indigo" },
  { key: "mandate_create", label: "Mandate Create", tone: "indigo" },
  { key: "mandate_activated", label: "Mandate Activated", tone: "emerald" },
  { key: "mandate_reject", label: "Mandate Rejected", tone: "rose" },
  { key: "make_transaction", label: "Make Transaction", tone: "indigo" },
  { key: "transaction_successful", label: "Transaction Successful", tone: "emerald" },
  { key: "transaction_failed", label: "Transaction Failed", tone: "rose" },
  // Physical route: forms submitted to the RTA / AMC (migration 0232).
  { key: "rta_forms_ready", label: "Forms Ready", tone: "indigo" },
  { key: "rta_client_signed", label: "Client Signed", tone: "indigo" },
  { key: "rta_submitted", label: "Submitted to RTA", tone: "amber" },
  { key: "rta_processed", label: "Processed by RTA", tone: "emerald" },
  { key: "rta_rejected", label: "Rejected by RTA", tone: "rose" },
  { key: "family_mapping", label: "Family Mapping", tone: "cyan" },
  { key: "update_information", label: "Update Information", tone: "cyan" },
  { key: "add_in_review_sheet", label: "Active Client", tone: "emerald" },
];


export function InvestorsKanban({
  initialRows,
  flow = "standard",
}: {
  initialRows: InvestorRow[];
  /** "wcfw" = We Care's journey: the board holds only the steps after conversion. */
  flow?: "standard" | "wcfw";
}) {
  const wcfw = flow === "wcfw";
  const stages: readonly Stage[] = wcfw ? WCFW_CLIENT_BOARD : CLIENT_PHASE_STAGES;
  const columnOf = (stageKey: string) =>
    wcfw ? wcfwClientBoardColumn(stageKey) : CLIENT_PHASE_STAGES.some((s) => s.key === stageKey) ? stageKey : "add_in_review_sheet";
  const router = useRouter();
  const [rows, setRows] = useState(initialRows);
  const [savingIds, setSavingIds] = useState<Set<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const byStage = useMemo(() => {
    const map: Record<string, InvestorRow[]> = {};
    for (const s of stages) map[s.key] = [];
    for (const r of rows) map[columnOf(r.stageKey)].push(r);
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, wcfw]);

  function handleDragStart(e: DragStartEvent) {
    setActiveId(String(e.active.id));
  }

  async function handleDragEnd(e: DragEndEvent) {
    setActiveId(null);
    const invId = String(e.active.id);
    const targetStage = e.over?.id ? String(e.over.id) : null;
    if (!targetStage) return;
    // "Older onboarding" is not a step of the journey: nothing moves into it.
    if (targetStage === WCFW_FROM_BEFORE) return;
    const current = rows.find((r) => r.investor.id === invId);
    if (!current) return;
    if (current.stageKey === targetStage || columnOf(current.stageKey) === targetStage) return;
    if (!current.leadId) {
      // Direct-import — no source lead, no blueprint instance to advance.
      return;
    }

    setError(null);
    const previousStage = current.stageKey;
    setRows((prev) =>
      prev.map((r) =>
        r.investor.id === invId ? { ...r, stageKey: targetStage } : r
      )
    );
    setSavingIds((s) => new Set(s).add(invId));

    try {
      const res = await fetch(`/api/leads/${current.leadId}/blueprint/advance`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          toStageKey: targetStage,
          remarks: "Manual stage change via Clients Kanban drag-and-drop.",
          // Kanban drag is an explicit admin-override — skip the SOP graph
          // and the multi-hop walk. Without this, dragging a card that's
          // still at a lead-phase stage (e.g. won_lead, where conversion
          // leaves it) to a client-phase column would fail.
          force: true,
        }),
      });
      if (!res.ok) {
        // Revert + surface the API error so the user knows why.
        const j = await res.json().catch(() => ({}));
        console.warn("[InvestorsKanban] advance failed:", j.error ?? res.status);
        setError(j.error ?? `Failed to move client stage (${res.status})`);
        setRows((prev) =>
          prev.map((r) =>
            r.investor.id === invId ? { ...r, stageKey: previousStage } : r
          )
        );
      } else {
        router.refresh();
      }
    } finally {
      setSavingIds((s) => {
        const next = new Set(s);
        next.delete(invId);
        return next;
      });
    }
  }

  const activeRow = rows.find((r) => r.investor.id === activeId);

  return (
    <>
      {error && (
        <div className="mb-3 rounded-lg border border-destructive/30 bg-destructive/5 text-destructive text-xs px-3 py-2 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="hover:opacity-70 text-sm font-semibold">✕</button>
        </div>
      )}
      <DndContext
        id="clients-kanban"
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        autoScroll={{ enabled: true, threshold: { x: 0.12, y: 0 }, acceleration: 4, interval: 10 }}
      >
      <div className="overflow-x-auto scrollbar-thin pb-2 -mx-1 px-1">
        <div className="flex gap-3">
          {stages.map((s) => (
            <KanbanColumn
              key={s.key}
              stage={s}
              rows={byStage[s.key] ?? []}
              savingIds={savingIds}
              showStep={s.key === WCFW_FROM_BEFORE}
            />
          ))}
        </div>
      </div>
      <DragOverlay>
        {activeRow ? <InvestorCard row={activeRow} dragging /> : null}
      </DragOverlay>
    </DndContext>
    </>
  );
}

function KanbanColumn({
  stage,
  rows,
  savingIds,
  showStep = false,
}: {
  stage: Stage;
  rows: InvestorRow[];
  savingIds: Set<string>;
  /** Name the journey step each card is on (the "Older onboarding" column). */
  showStep?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.key });
  // The Leads board's column, so the two boards read the same.
  const tone = TONE_STYLES[stage.tone as keyof typeof TONE_STYLES] ?? TONE_STYLES.slate;
  return (
    <div
      ref={setNodeRef}
      className={`flex-1 min-w-56 rounded-xl border ${
        isOver ? `${tone.ring} ring-2 ring-offset-1 border-transparent` : "border-border/70"
      } ${tone.bg} flex flex-col transition-shadow duration-150`}
    >
      <div className="px-3 pt-3 pb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`size-2 rounded-full ${tone.strip} flex-shrink-0`} />
          <span className={`text-2xs font-bold uppercase tracking-wide whitespace-nowrap ${tone.text}`}>{stage.label}</span>
        </div>
        <span className={`chip text-2xs ${tone.chip} font-bold tabular-nums flex-shrink-0`}>{rows.length}</span>
      </div>
      <div className={`h-0.5 ${tone.strip} mx-3 rounded-full opacity-60`} />
      <div className="p-2 space-y-2 flex-1 min-h-[120px] max-h-[70vh] overflow-y-auto">
        {rows.length === 0 ? (
          <div className="flex items-center justify-center h-24 text-2xs text-muted-foreground">No clients here</div>
        ) : (
          rows.map((r) => (
            <InvestorCard
              key={r.investor.id}
              row={r}
              saving={savingIds.has(r.investor.id)}
              step={showStep ? `At: ${WCFW_STAGE_NAMES[r.stageKey] ?? wcfwStageDisplay(r.stageKey)}` : null}
            />
          ))
        )}
      </div>
    </div>
  );
}

function initialsOf(name: string) {
  return name
    .split(" ")
    .map((n) => n[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

/** The Leads board's card, with a client's facts in its slots. */
function InvestorCard({
  row,
  dragging,
  saving,
  step,
}: {
  row: InvestorRow;
  dragging?: boolean;
  saving?: boolean;
  /** The journey step the client is still on, when the column does not say it. */
  step?: string | null;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: row.investor.id,
    disabled: !row.leadId, // direct-import clients aren't draggable
  });
  const style = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined;
  const aum = row.investor.aum ? Number(row.investor.aum) : 0;
  const sip = row.investor.activeSipAmount ? Number(row.investor.activeSipAmount) : 0;
  const pan = row.investor.pan && row.investor.pan !== "—" && !row.investor.pan.startsWith("NOPAN") ? row.investor.pan : null;

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`group relative rounded-lg bg-card border border-l-[3px] border-l-primary/60 p-2.5 text-xs transition-all duration-150 ${
        row.leadId ? "cursor-grab active:cursor-grabbing" : "cursor-default"
      } ${isDragging || dragging ? "opacity-30 border-brand-cyan" : "hover:shadow-md hover:-translate-y-0.5 border-border/70"}`}
    >
      {saving && <Loader2 className="absolute top-1.5 right-1.5 size-3 animate-spin text-brand-cyan" />}

      <div className="min-w-0 pr-6">
        <Link
          href={`/dashboard/investors/${row.investor.id}`}
          className="font-semibold text-foreground text-xs inline-block max-w-full truncate align-bottom hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          {row.investor.name}
        </Link>
        {pan && <div className="text-2xs text-muted-foreground tabular-nums truncate mt-0.5">{pan}</div>}
      </div>

      {step && (
        <div className="mt-1.5">
          <span className="chip text-2xs inline-flex items-center gap-1 border border-border text-muted-foreground">{step}</span>
        </div>
      )}

      <div className="mt-2 flex items-center gap-1.5">
        {row.investor.segmentTag && (
          <span className="chip text-2xs truncate bg-secondary text-secondary-foreground">{row.investor.segmentTag}</span>
        )}
        <span className="ml-auto shrink-0 text-2xs tabular-nums text-muted-foreground">
          {aum > 0 ? `AUM ${formatINR(aum)}` : sip > 0 ? `SIP ${formatINR(sip)}` : ""}
        </span>
      </div>

      <div className="mt-2 pt-2 border-t border-border/60 flex items-center gap-2">
        {row.rmName ? (
          <span
            className="size-6 shrink-0 rounded-full bg-secondary text-foreground/80 grid place-items-center text-2xs font-semibold"
            title={`RM: ${row.rmName}`}
            aria-label={`RM: ${row.rmName}`}
          >
            {initialsOf(row.rmName)}
          </span>
        ) : (
          <span
            className="size-6 shrink-0 rounded-full border border-dashed border-border grid place-items-center text-2xs text-muted-foreground"
            title="No RM assigned"
            aria-label="No RM assigned"
          >
            ?
          </span>
        )}
        <span className="ml-auto text-2xs tabular-nums text-muted-foreground">
          {aum > 0 && sip > 0 ? `SIP ${formatINR(sip)}` : row.leadId ? "" : "Direct entry"}
        </span>
      </div>
    </div>
  );
}
