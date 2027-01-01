"use client";

/**
 * GuidedStageActions — replaces the generic "Next action" chip strip.
 *
 * For the current stage, looks up STAGE_ACTIONS (catalog) and renders 1-3
 * primary buttons. Each button:
 *
 *   1. On click, calls /api/leads/[id]/blueprint/can-advance?to=<target>
 *      to check whether the prerequisite artefact exists (call log,
 *      meeting, proposal, risk profile, …).
 *
 *   2. If satisfied → fires the action's behaviour:
 *        - `open_dialog`   → opens an in-place modal
 *        - `navigate`      → routes to a form page
 *        - `advance_only`  → directly POSTs blueprint/advance
 *        - `call_api`      → calls a custom endpoint
 *      Then refreshes so the stepper above reflects the new stage.
 *
 *   3. If NOT satisfied → expands an inline checklist of unsatisfied
 *      items with direct CTAs (e.g. "Log the call now") so the user
 *      knows exactly what to do.
 *
 * The dialogs themselves come from the existing leads/actions
 * components — we just trigger them via callbacks.
 */
import { useId, useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Circle,
  Copy,
  ExternalLink,
  Loader2,
  SkipForward,
  Sparkles,
} from "lucide-react";
import type { StageAction, DialogKind } from "@/lib/blueprints/stage-actions";
import { stageActionsFor, wcfwSkipSteps, type LeadFlow } from "@/lib/blueprints/wcfw-flow";
import { confirmDialog, promptDialog } from "@/components/ui/ConfirmProvider";
import { ScheduleMeetingModal } from "@/components/review-meetings/ScheduleMeetingModal";
import { CompleteMeetingModal } from "@/components/review-meetings/CompleteMeetingModal";
import { DateTimeField } from "@/components/ui/DateTimeField";
import { notify } from "@/components/ui/Toast";
import { SelectField } from "@/components/ui/SelectField";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";

/** Does this href open the schedule-meeting page? If so we pop a modal instead. */
const isMeetingHref = (href: string) => /\/review-meetings\/new\b/.test(href);
/** Does this href open the meetings list to mark one completed? Pop the inline
 *  complete-meeting modal instead of navigating away. */
const isCompleteMeetingHref = (href: string) => /\/review-meetings\?leadId=/.test(href);

type Prereq = {
  label: string;
  satisfied: boolean;
  hint?: string;
  cta?: { href: string; label: string };
};

/**
 * Transitions that, on confirm, ask for an assignee + a due date and auto-create
 * a pre-filled task for that team member (the task API notifies them). Each spec
 * carries a sensible task type, owning department, priority and a due date so
 * onboarding hand-offs are tracked, categorised and never sit undated.
 */
type TransitionTask = {
  title: string;
  type: string; // task taxonomy: follow_up | review_meeting | collect_document | kyc_renewal | custom
  department: "operations" | "compliance" | "back_office";
  priority: "high" | "normal" | "urgent";
  /** Default due date = today + this many days (editable in the dialog). */
  dueInDays: number;
};
const TASK_ON_TRANSITION: Record<string, TransitionTask> = {
  // Fresh KYC: the pop-up also asks Online or Physical KYC (KYC_MODES), and the
  // task's title follows that choice — the title here is the fallback.
  kyc_registered: { title: "Register fresh KYC with the KRA", type: "kyc_renewal", department: "compliance", priority: "high", dueInDays: 2 },
  modify_kyc: { title: "Correct & resubmit KYC (address / bank / nominee)", type: "kyc_renewal", department: "compliance", priority: "high", dueInDays: 2 },
  physical_kyc: { title: "Complete physical KYC / IPV (in-person verification)", type: "kyc_renewal", department: "operations", priority: "high", dueInDays: 3 },
  ucc_create: { title: "Create UCC (BSE / NSE Unique Client Code)", type: "follow_up", department: "operations", priority: "high", dueInDays: 2 },
  mandate_create: { title: "Register the SIP mandate (NACH / e-mandate)", type: "follow_up", department: "operations", priority: "high", dueInDays: 3 },
};

/** The KYC route picked when a FRESH KYC is registered — it names the task that is created. */
const KYC_MODES = {
  online: { label: "Online KYC", hint: "e-KYC via Aadhaar OTP / DigiLocker", title: "Online KYC (fresh) — e-KYC via Aadhaar OTP / DigiLocker" },
  physical: { label: "Physical KYC", hint: "In-person verification (IPV) with documents", title: "Physical KYC (fresh) — in-person verification (IPV)" },
} as const;
type KycMode = keyof typeof KYC_MODES;

/** Steps whose pop-up opens every time: the task ones (assignee + due date) and
 *  the two "already active" ones (UCC number, mandate details). */
const POPUP_STAGES = new Set([...Object.keys(TASK_ON_TRANSITION), "ucc_activated", "mandate_activated"]);

/** Tell the person what became of the step's task in the Tasks module (the
 *  advance API reports it for client onboarding steps only). */
function announceTask(task?: { status: string; title?: string | null; assigneeName?: string | null; reason?: string }) {
  if (!task) return;
  if (task.status === "created") {
    notify.success(`"${task.title}"${task.assigneeName ? ` — assigned to ${task.assigneeName}` : ""}. It is in Tasks, open.`, "Task created");
  } else if (task.status === "exists") {
    notify.info(`${task.title ? `"${task.title}" is` : "This step's task is"} already open in Tasks.`, "Task already open");
  } else if (task.status === "skipped") {
    notify.warning(`No task was created for this step (${task.reason ?? "unknown reason"}).`, "Task not created");
  }
}

/** Loop stages that schedule a next-touch reminder for the lead owner. */
const NEXT_TOUCH_STAGES = new Set(["call_back_later", "call_not_connected", "contact_in_future"]);

/** Structured lost reasons captured when a lead is marked Not Qualified — feeds
 *  win/loss analytics (persisted to leads.lost_reason by the advance route). */
const LOST_REASONS = [
  "Not interested",
  "No budget / can't invest now",
  "Chose a competitor",
  "Unhappy with charges / commission",
  "Unreachable / no response",
  "Not eligible (NRI / KYC / docs)",
  "Bad timing — revisit later",
  "Duplicate / invalid lead",
  "Other",
];

type Outcome =
  | { kind: "advanced" }
  | { kind: "needs_action"; items: Prereq[]; targetStage: string }
  | { kind: "sent"; ok?: boolean; message: string; url?: string | null; waMeUrl?: string | null }
  | { kind: "error"; message: string };

export function GuidedStageActions({
  leadId,
  investorId,
  currentStage,
  pipeline,
  flow,
  hideTip = false,
  stepNames,
  onOpenDialog,
  onAfterAdvance,
}: {
  /** Step key → the firm's name for it; given where steps may be skipped. */
  stepNames?: Record<string, string>;
  /** No "Tip:" line under the buttons (We Care's client page). */
  hideTip?: boolean;
  leadId: string;
  /** The client this lead became — the `{investorId}` in a step's link. */
  investorId?: string | null;
  currentStage: string;
  /** Lead's product pipeline (mf | insurance | general). Filters product-
   *  specific actions (e.g. Won-Lead onboarding branch). */
  pipeline?: string;
  /** The firm's journey — We Care's has its own buttons (lib/blueprints/wcfw-flow). */
  flow?: LeadFlow;
  onOpenDialog?: (kind: DialogKind) => void;
  onAfterAdvance?: () => void;
}) {
  const uid = useId();
  const router = useRouter();
  // We Care calls the exchange code the IIN (NSE) / CAN (MFU).
  const codeName = flow === "wcfw" ? "IIN / CAN" : "UCC";
  const stepTaskTitle = (stage: string) =>
    flow === "wcfw" && stage === "ucc_create" ? "Create the IIN (NSE) / CAN (MFU)" : TASK_ON_TRANSITION[stage]?.title ?? "";
  const [busy, setBusy] = useState<string | null>(null);
  // The step "Skip" is set to jump to; null while its row is closed.
  const [skipTo, setSkipTo] = useState<string | null>(null);
  useEffect(() => setSkipTo(null), [currentStage]);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  
  // Zoho CRM Blueprint Transition Dialog states
  const [transitioningAction, setTransitioningAction] = useState<StageAction | null>(null);
  const [missingFields, setMissingFields] = useState<Array<{ key: string; label: string; type: string; options?: string[] }>>([]);
  const [fieldValues, setFieldValues] = useState<Record<string, any>>({});
  const [remarks, setRemarks] = useState("");
  // Next-touch date — drives a reminder task on the loop stages (call back,
  // not connected, contact in future) so parked leads never go silent.
  const [callBackAt, setCallBackAt] = useState("");
  // Required when closing a lead as "Not Qualified" — structured lost reason
  // (the leads table + advance route already persist it; the UI now asks).
  const [lostReason, setLostReason] = useState("");
  // How many times this lead has already hit "Call Not Connected" — drives a
  // "stop chasing a dead number" nudge after repeated misses.
  const [notConnectedCount, setNotConnectedCount] = useState<number | null>(null);
  // Required when transitioning to "ucc_create" — who the auto-created UCC task
  // is assigned to.
  const [taskAssigneeId, setTaskAssigneeId] = useState("");
  const [kycMode, setKycMode] = useState<KycMode | "">("");
  // Default due date for the auto-created task (today + spec.dueInDays); editable.
  const [taskDueAt, setTaskDueAt] = useState("");
  const [teamUsers, setTeamUsers] = useState<Array<{ id: string; name: string }>>([]);
  // Required when transitioning to "ucc_activated" — stored on the client master.
  const [uccNumber, setUccNumber] = useState("");
  // We Care: which code it is — NSE IIN fills the client's CAN (NSE) field.
  const [codePlatform, setCodePlatform] = useState<"nse" | "mfu" | "bse">("nse");
  // Required when transitioning to "mandate_activated" — stored on the client.
  const [mandateBanks, setMandateBanks] = useState<Array<{ bankName?: string; accountMasked?: string; ifsc?: string; accountType?: string }>>([]);
  const [mandateBankIdx, setMandateBankIdx] = useState("");
  const [mandateBankName, setMandateBankName] = useState(""); // free-text when no saved accounts
  const [mandateAmount, setMandateAmount] = useState("");
  const [mandateRef, setMandateRef] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Schedule-meeting popup — opened instead of navigating to the meeting page.
  const [meetingModalOpen, setMeetingModalOpen] = useState(false);
  // Complete-meeting popup — opened from the "mark meeting completed" prereq so
  // the RM completes the meeting inline instead of opening the meetings page.
  const [completeMeetingOpen, setCompleteMeetingOpen] = useState(false);
  // The lead's current proposal — drives the proposal buttons at Meeting Done
  // and Proposal Sent (Create → Send → Approved). undefined = not loaded yet.
  const [leadProposal, setLeadProposal] = useState<{ id: string; number: string; status: string } | null | undefined>(undefined);
  const usesProposal = stageActionsFor(flow, currentStage).some((a) => a.behaviour.kind === "proposal");
  useEffect(() => {
    if (!usesProposal) return;
    let cancelled = false;
    fetch(`/api/leads/${leadId}/proposal`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { proposal: null }))
      .then((j) => { if (!cancelled) setLeadProposal(j?.proposal ?? null); })
      .catch(() => { if (!cancelled) setLeadProposal(null); });
    return () => { cancelled = true; };
  }, [usesProposal, leadId, currentStage]);

  // Load the client's saved bank accounts when a mandate-activation modal opens,
  // so the "select bank" picker is populated.
  useEffect(() => {
    if (transitioningAction?.targetStage !== "mandate_activated") return;
    let cancelled = false;
    (async () => {
      try {
        const j = await fetch(`/api/leads/${leadId}/capture-kyc`).then((r) => r.json()).catch(() => ({}));
        if (!cancelled) setMandateBanks(Array.isArray(j.bankAccounts) ? j.bankAccounts : []);
      } catch {
        /* picker falls back to free-text bank-name entry */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [transitioningAction?.targetStage, leadId]);

  // Load the team list once, when a task-creating transition modal opens, so the
  // "Assign to" picker can be populated.
  useEffect(() => {
    if (!TASK_ON_TRANSITION[transitioningAction?.targetStage ?? ""] || teamUsers.length > 0) return;
    let cancelled = false;
    (async () => {
      try {
        const j = await fetch("/api/employees?limit=200").then((r) => r.json()).catch(() => ({}));
        const list = (j.employees ?? j.rows ?? j.data ?? []) as Array<{ id: string; name: string }>;
        if (!cancelled) setTeamUsers(list.map((u) => ({ id: u.id, name: u.name ?? "—" })));
      } catch {
        /* picker just stays empty — handled by validation */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [transitioningAction?.targetStage, teamUsers.length]);

  // Prefill the auto-task's due date when a task-creating transition modal opens.
  useEffect(() => {
    const spec = TASK_ON_TRANSITION[transitioningAction?.targetStage ?? ""];
    if (!spec) return;
    // datetime-local prefill (date + time) so the user can set an exact deadline.
    setTaskDueAt(toLocalInput(Date.now() + spec.dueInDays * 86400000));
  }, [transitioningAction?.targetStage]);

  // Prefill the next-touch date for the loop stages so the reminder defaults to a
  // sensible time: "not connected" → tomorrow, "contact in future" → +30 days.
  // (Call-back-later stays blank — the lead asked for a specific time.)
  useEffect(() => {
    const stage = transitioningAction?.targetStage;
    if (stage === "call_not_connected") {
      setCallBackAt(toLocalInput(Date.now() + 1 * 86400000));
    } else if (stage === "contact_in_future") {
      setCallBackAt(toLocalInput(Date.now() + 30 * 86400000));
    }
  }, [transitioningAction?.targetStage]);

  // Count prior "Call Not Connected" entries so we can nudge the RM to stop
  // chasing a dead number after a few misses.
  useEffect(() => {
    if (transitioningAction?.targetStage !== "call_not_connected") return;
    let cancelled = false;
    (async () => {
      try {
        const j = await fetch(`/api/leads/${leadId}/blueprint`).then((r) => r.json()).catch(() => ({}));
        const hist = Array.isArray(j?.history) ? j.history : [];
        const n = hist.filter((h: any) => h?.stageKey === "call_not_connected").length;
        if (!cancelled) setNotConnectedCount(n);
      } catch {
        if (!cancelled) setNotConnectedCount(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [transitioningAction?.targetStage, leadId]);

  // "Documents Received" opens a full page where the MFD fills the client's
  // KYC / account-opening details on their behalf; saving writes them to the
  // client master and advances the stage, then comes back here.
  function openCollectDetails() {
    const back = `${window.location.pathname}${window.location.search}`;
    router.push(`/dashboard/leads/${leadId}/documents-received?back=${encodeURIComponent(back)}`);
  }

  // Show only the actions for this lead's pipeline. Untagged actions show for
  // everyone; tagged ones (e.g. Won-Lead's "Request Documents" vs "Start
  // Insurance Onboarding") show only for their matching pipeline.
  const lp = pipeline ?? "mf";
  const actions = stageActionsFor(flow, currentStage)
    .filter((a) => !a.pipelines || a.pipelines.includes(lp))
    // "View Proposal" needs a proposal to open.
    .filter((a) => !(a.behaviour.kind === "proposal" && a.behaviour.step === "open" && !leadProposal))
    .map((a) => proposalAware(a, leadProposal));

  if (actions.length === 0) {
    return null; // terminal / boundary stage — nothing to do here
  }

  async function checkPrereq(targetStage: string): Promise<{ ok: boolean; items: Prereq[]; missingFields?: any[] }> {
    const url = `/api/leads/${leadId}/blueprint/can-advance?to=${encodeURIComponent(targetStage)}`;
    // A non-OK response (session expiry, 404, 500) is a TRANSPORT failure, not
    // "prerequisites unmet" — throw so the caller can show a real error instead
    // of a misleading empty checklist. One that is not the API's own answer (no
    // `error` in a JSON body: the server mid-restart or recompiling, a dropped
    // connection) is retried once first — a busy server answered a valid route
    // with a bare 404 and stranded the user on "Couldn't check this step".
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(url).catch(() => null);
      if (res?.ok) return (await res.json()) as { ok: boolean; items: Prereq[]; missingFields?: any[] };
      const j = res ? await res.json().catch(() => ({})) : {};
      if (j?.error) throw new Error(j.error);
      if (attempt >= 2) {
        throw new Error(
          res
            ? `Couldn't check prerequisites (HTTP ${res.status}). Please try again.`
            : "Couldn't reach the server. Check your connection and try again.",
        );
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  async function advance(targetStage: string, remarks?: string): Promise<boolean> {
    const res = await fetch(`/api/leads/${leadId}/blueprint/advance`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ toStageKey: targetStage, remarks }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      console.warn("[advance] failed:", j.error);
      return false;
    }
    const d = await res.json().catch(() => ({}));
    announceTask(d?.task);
    return true;
  }

  // Skip (We Care): move past steps without doing them. The steps jumped over
  // stay undone — no record is made for them — and the history says "Skipped".
  const skip = flow === "wcfw" && stepNames && !investorId ? wcfwSkipSteps(currentStage, pipeline) : null;

  async function skipAhead(target: string) {
    setBusy("skip");
    try {
      const res = await fetch(`/api/leads/${leadId}/blueprint/advance`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ toStageKey: target, force: true, remarks: `Skipped from ${stepNames?.[currentStage] ?? currentStage}` }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(j?.error ?? "Could not skip the step.");
        return;
      }
      announceTask(j?.task);
      setSkipTo(null);
      setOutcome(null);
      onAfterAdvance?.();
    } catch {
      notify.error("Could not skip the step. Check your connection.");
    } finally {
      setBusy(null);
    }
  }

  // The proposal steps go straight to the proposal module — no prerequisite
  // checklist: the proposal IS the prerequisite, and these buttons create it.
  async function handleProposal(action: StageAction, step: "create_or_send" | "open" | "accept") {
    const p = leadProposal;
    if (step === "create_or_send" || step === "open") {
      const reusable = p && !["rejected", "expired"].includes(p.status);
      router.push(reusable ? `/dashboard/proposals/${p!.id}` : `/dashboard/proposals/new?leadId=${leadId}`);
      return;
    }
    // accept
    if (!p) {
      // We Care's journey needs the proposal itself: nothing to approve.
      if (flow === "wcfw") {
        setOutcome({ kind: "error", message: "There is no proposal on file for this lead. Create the proposal and send it to the client first." });
        return;
      }
      // Moved to Proposal Sent by hand, with nothing on file: the old path.
      onOpenDialog?.("won_lead_product");
      return;
    }
    if (p.status === "draft" || p.status === "ready") {
      setOutcome({ kind: "error", message: `Proposal ${p.number} has not been sent to the client yet. Open it and send it first.` });
      return;
    }
    if (!["sent", "viewed", "changes_requested"].includes(p.status)) {
      router.push(`/dashboard/proposals/${p.id}`);
      return;
    }
    const ok = await confirmDialog({
      title: `Mark proposal ${p.number} approved?`,
      message: flow === "wcfw"
        ? "The client is sent the document checklist and the lead moves on to Documents."
        : "The lead becomes Won and the client is sent the document checklist to start onboarding.",
      confirmLabel: "Yes, client approved",
    });
    if (!ok) return;
    setBusy(action.key);
    setOutcome(null);
    try {
      const res = await fetch(`/api/proposals/${p.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "accepted" }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setOutcome({ kind: "error", message: j.error ?? "Could not mark the proposal approved." });
        return;
      }
      setOutcome({ kind: "advanced" });
      router.refresh();
      window.dispatchEvent(new CustomEvent("blueprint:refresh"));
      onAfterAdvance?.();
    } catch (e: any) {
      setOutcome({ kind: "error", message: e?.message ?? "Network error" });
    } finally {
      setBusy(null);
    }
  }

  /** A navigate step's link: `{id}` = the lead, `{investorId}` = its client.
   *  A page of the journey gets `back` so it returns here. Null (with the
   *  reason shown) when the step needs a client the lead has not become. */
  function stepHref(pattern: string): string | null {
    if (pattern.includes("{investorId}") && !investorId) {
      setOutcome({ kind: "error", message: "Convert this lead to a client first." });
      return null;
    }
    let href = pattern.replace("{id}", leadId).replace("{investorId}", investorId ?? "");
    if (href.startsWith(`/dashboard/leads/${leadId}/`)) {
      href += `${href.includes("?") ? "&" : "?"}back=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`;
    }
    return href;
  }

  async function handleClick(action: StageAction) {
    // A rejection asks why; the answer is the step's remark on the history.
    if (action.requireReason && action.behaviour.kind === "advance_only") {
      const why = await promptDialog({
        title: action.label,
        label: "Reason",
        placeholder: "Why? e.g. name mismatch with PAN, bank signature mismatch",
        confirmLabel: action.label,
        multiline: true,
        maxLength: 500,
      });
      if (!why || !why.trim()) return;
      setBusy(action.key);
      setOutcome(null);
      try {
        const res = await fetch(`/api/leads/${leadId}/blueprint/advance`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ toStageKey: action.targetStage, remarks: `${action.label}: ${why.trim()}` }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          setOutcome({ kind: "error", message: j?.error ?? "Couldn't move to this step. Please try again." });
          return;
        }
        announceTask((await res.json().catch(() => ({})))?.task);
        router.refresh();
        window.dispatchEvent(new CustomEvent("blueprint:refresh"));
        onAfterAdvance?.();
        setOutcome({ kind: "advanced" });
      } finally {
        setBusy(null);
      }
      return;
    }
    if (action.behaviour.kind === "proposal") {
      await handleProposal(action, action.behaviour.step);
      return;
    }

    // "Documents Received" / "Documents Already Received" → instead of the
    // generic prereq checklist, open a popup so the MFD can fill the client's
    // required details on their behalf. Submitting saves them to the client
    // master and advances to Documents Received.
    if (action.targetStage === "documents_received") {
      openCollectDetails();
      return;
    }
    // A step done on its own page of the journey (e.g. Update Client
    // Information: the required details still missing) opens straight away —
    // that page is where the step's checklist gets filled in.
    if (action.behaviour.kind === "navigate" && action.behaviour.hrefPattern.startsWith("/dashboard/leads/{id}/")) {
      const href = stepHref(action.behaviour.hrefPattern);
      if (href) router.push(href);
      return;
    }

    setBusy(action.key);
    setOutcome(null);
    try {
      // 1. If the action targets a *forward* stage, check prereqs first.
      const forwardJump = action.targetStage && action.targetStage !== currentStage;
      if (forwardJump) {
        let pre: { ok: boolean; items: Prereq[]; missingFields?: any[] };
        try {
          pre = await checkPrereq(action.targetStage);
        } catch (e: any) {
          setOutcome({ kind: "error", message: e?.message ?? "Couldn't check prerequisites. Please try again." });
          return;
        }
        if (!pre.ok) {
          // The only thing missing is the meeting itself → open the meeting
          // form straight away. Clicking "Schedule Meeting" used to show a
          // "Before moving on" checklist whose one item was… "schedule a
          // meeting", a second click away. Same for "mark the meeting completed".
          const open = pre.items.filter((p) => !p.satisfied);
          if (open.length > 0 && open.every((p) => p.cta && isMeetingHref(p.cta.href))) {
            setMeetingModalOpen(true);
            return;
          }
          if (open.length > 0 && open.every((p) => p.cta && isCompleteMeetingHref(p.cta.href))) {
            setCompleteMeetingOpen(true);
            return;
          }
          // Show the checklist of unsatisfied items.
          setOutcome({
            kind: "needs_action",
            items: pre.items,
            targetStage: action.targetStage,
          });
          return;
        }

        // Show the generic transition modal ONLY for direct "advance_only" jumps —
        // those have no dialog of their own, so the modal is where we collect any
        // remarks / required fields. Dialog-backed actions (Call Done → log_call,
        // Meeting Done → log_past_meeting, …) must open their OWN richer dialog
        // (e.g. the Log Activity panel) where the user records the call/meeting;
        // saving that artefact auto-advances the stage and fills required fields
        // like LastContactAt. So we deliberately do NOT intercept them here even
        // when the target stage lists missing fields — the dialog supplies them.
        // "KYC Validated" asks for nothing: one click sets the client's KYC
        // status to verified (server, blueprint/advance) and moves on.
        if (action.behaviour.kind === "advance_only" && NO_NOTES_STAGES.has(action.targetStage) && !(pre.missingFields ?? []).length) {
          const moved = await advance(action.targetStage, `Action: ${action.label}`);
          if (!moved) {
            setOutcome({ kind: "error", message: "Couldn't move to this step. Please try again." });
            return;
          }
          router.refresh();
          window.dispatchEvent(new CustomEvent("blueprint:refresh"));
          onAfterAdvance?.();
          setOutcome({ kind: "advanced" });
          return;
        }
        if (action.behaviour.kind === "advance_only") {
          // Nothing to fill in, nothing to ask: move straight on. The pop-up
          // takes no notes (removed at the firm's request), so it opens only
          // for a step's required fields.
          // The five steps that hand work to someone (fresh KYC, create UCC,
          // register mandate) or record what the client already has (UCC,
          // mandate) always open it: it is where the task is assigned and the
          // UCC / mandate details are typed. The three call loops (Call Back
          // Later, Call Not Connected, Contact in Future) always open it too:
          // it is where the next follow-up date is picked. So does closing a
          // lead (Not Qualified and its siblings): it asks why.
          if (!(pre.missingFields ?? []).length && !POPUP_STAGES.has(action.targetStage)
            && !NEXT_TOUCH_STAGES.has(action.targetStage) && action.targetStage !== "not_qualified") {
            const moved = await advance(action.targetStage, `Action: ${action.label}`);
            if (!moved) {
              setOutcome({ kind: "error", message: "Couldn't move to this step. Please try again." });
              return;
            }
            router.refresh();
            window.dispatchEvent(new CustomEvent("blueprint:refresh"));
            onAfterAdvance?.();
            setOutcome({ kind: "advanced" });
            return;
          }
          setTransitioningAction(action);
          setMissingFields(pre.missingFields ?? []);
          setFieldValues({});
          setRemarks("");
          setError(null);
          return;
        }
      }

      // 2. Run the behaviour.
      switch (action.behaviour.kind) {
        case "open_dialog":
          // Defer to the page-level handler (existing LeadActions dialogs).
          onOpenDialog?.(action.behaviour.dialog);
          // The dialog's onSave will trigger router.refresh() — and the
          // smart auto-advance pipeline (call log creates → first_call_pending,
          // meeting created → appointment_scheduled, etc.) will move the
          // blueprint without us calling advance here.
          break;

        case "navigate": {
          const href = stepHref(action.behaviour.hrefPattern);
          if (!href) break;
          // Schedule-meeting → open the meeting form in a popup instead of
          // navigating away from the lead.
          if (isMeetingHref(href)) { setMeetingModalOpen(true); break; }
          router.push(href);
          break;
        }

        case "call_api": {
          const endpoint = action.behaviour.endpoint.replace("{id}", leadId);
          const res = await fetch(endpoint, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(action.behaviour.body ?? {}),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            setOutcome({ kind: "error", message: data?.error ?? "The action could not be completed." });
            break;
          }
          if (action.behaviour.afterStage) {
            await advance(action.behaviour.afterStage);
          }
          router.refresh();
          window.dispatchEvent(new CustomEvent("blueprint:refresh"));
          onAfterAdvance?.();
          // If the endpoint reports what it did (e.g. email + WhatsApp sent), show it.
          // We deliberately do NOT auto-open WhatsApp — the link is shown below
          // so the advisor can copy it and send it however they prefer.
          if (typeof data?.summary === "string") {
            setOutcome({ kind: "sent", ok: data.ok !== false, message: data.summary, url: data.url ?? null, waMeUrl: data.waMeUrl ?? null });
          } else {
            setOutcome({ kind: "advanced" });
          }
          break;
        }

        case "advance_only": {
          if (forwardJump) {
            await advance(action.targetStage, `Action: ${action.label}`);
          }
          router.refresh();
          window.dispatchEvent(new CustomEvent("blueprint:refresh"));
          onAfterAdvance?.();
          setOutcome({ kind: "advanced" });
          break;
        }
      }
    } finally {
      setBusy(null);
    }
  }

  async function handleCompleteTransition() {
    if (!transitioningAction) return;

    // Validate that all missing required fields are filled out
    for (const f of missingFields) {
      if (!fieldValues[f.key]) {
        setError(`Please fill out the required field: ${f.label}`);
        return;
      }
    }

    // Loop stages (call back / not connected / contact in future) require a
    // next-touch date — it schedules the reminder so the lead never goes silent.
    const needsNextTouch = NEXT_TOUCH_STAGES.has(transitioningAction.targetStage);
    if (needsNextTouch && !callBackAt) {
      setError("Please pick when to follow up — we'll remind you then.");
      return;
    }

    // "Not Qualified" requires a structured lost reason (feeds win/loss analytics).
    const isNotQualified = transitioningAction.targetStage === "not_qualified";
    if (isNotQualified && !lostReason) {
      setError("Please pick why this lead is being closed.");
      return;
    }

    // Task-creating transitions (KYC, UCC, Mandate, …) require an assignee — we
    // auto-create the pre-filled task for them after the stage moves.
    const taskSpec = TASK_ON_TRANSITION[transitioningAction.targetStage];
    const isFreshKyc = transitioningAction.targetStage === "kyc_registered";
    if (isFreshKyc && !kycMode) {
      setError("Choose Online KYC or Physical KYC.");
      return;
    }
    if (taskSpec && !taskAssigneeId) {
      setError("Please choose who to assign the task to.");
      return;
    }

    // "UCC Activated" requires the UCC number — stored on the client master.
    const isUccActivated = transitioningAction.targetStage === "ucc_activated";
    if (isUccActivated && !uccNumber.trim()) {
      setError(`Please enter the ${codeName} number.`);
      return;
    }

    // "Mandate Activated" — capture bank + amount (+ approval ref) for the client.
    const isMandateActivated = transitioningAction.targetStage === "mandate_activated";
    const selectedBank = mandateBanks.length && mandateBankIdx !== "" ? mandateBanks[Number(mandateBankIdx)] : null;
    if (isMandateActivated) {
      const bankChosen = mandateBanks.length ? !!selectedBank : mandateBankName.trim() !== "";
      if (!bankChosen) {
        setError("Please select the bank the mandate is registered on.");
        return;
      }
      const amt = Number(mandateAmount);
      if (!mandateAmount.trim() || isNaN(amt) || amt <= 0) {
        setError("Please enter a valid mandate amount.");
        return;
      }
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/leads/${leadId}/blueprint/advance`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          toStageKey: transitioningAction.targetStage,
          remarks: remarks || `Transitioned to ${transitioningAction.targetStage}`,
          fields: {
            ...fieldValues,
            ...(isNotQualified ? { lostReason, lostAt: new Date().toISOString() } : {}),
          },
          callBackAt: needsNextTouch ? callBackAt : undefined,
          // The engine creates the step's task in the Tasks module.
          task: taskSpec
            ? {
                assigneeId: taskAssigneeId,
                dueAt: taskDueAt ? new Date(taskDueAt).toISOString() : undefined,
                title: isFreshKyc && kycMode ? KYC_MODES[kycMode].title : stepTaskTitle(transitioningAction.targetStage),
                type: taskSpec.type,
                priority: taskSpec.priority,
                description: isFreshKyc && kycMode
                  ? `${KYC_MODES[kycMode].label} chosen for the client's fresh KYC (${KYC_MODES[kycMode].hint}).`
                  : `Auto-created on the "${transitioningAction.targetStage.replace(/_/g, " ")}" transition.`,
              }
            : undefined,
          uccNumber: isUccActivated ? uccNumber.trim() : undefined,
          codePlatform: isUccActivated && flow === "wcfw" ? codePlatform : undefined,
          mandateBank: isMandateActivated ? (selectedBank?.bankName ?? mandateBankName.trim()) : undefined,
          mandateIfsc: isMandateActivated ? selectedBank?.ifsc : undefined,
          mandateAccountMasked: isMandateActivated ? selectedBank?.accountMasked : undefined,
          mandateAmount: isMandateActivated ? Number(mandateAmount) : undefined,
          mandateRef: isMandateActivated && mandateRef.trim() ? mandateRef.trim() : undefined,
        }),
      });

      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d?.error ?? "Failed to complete transition");
      announceTask(d?.task);

      setTransitioningAction(null);
      setCallBackAt("");
      setLostReason("");
      setNotConnectedCount(null);
      setTaskAssigneeId("");
      setKycMode("");
      setTaskDueAt("");
      setUccNumber("");
      setMandateBanks([]);
      setMandateBankIdx("");
      setMandateBankName("");
      setMandateAmount("");
      setMandateRef("");
      router.refresh();
      window.dispatchEvent(new CustomEvent("blueprint:refresh"));
      onAfterAdvance?.();
    } catch (e: any) {
      setError(e.message ?? "An error occurred");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-3">
      {/* Action buttons */}
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <button
            key={a.key}
            type="button"
            onClick={() => handleClick(a)}
            disabled={!!busy}
            className={`${toneClass(a.tone)} ${busy === a.key ? "opacity-70" : ""} text-sm whitespace-nowrap`}
            title={a.hint}
          >
            {busy === a.key ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Sparkles className="size-3.5" />
            )}
            {a.label}
          </button>
        ))}
        {skip && (
          <button
            type="button"
            onClick={() => setSkipTo((v) => (v ? null : skip.start))}
            disabled={!!busy}
            aria-expanded={!!skipTo}
            className="btn-ghost text-sm whitespace-nowrap"
          >
            <SkipForward className="size-3.5" /> Skip
          </button>
        )}
      </div>

      {skip && skipTo && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm">Skip to</span>
          <Select
            className="w-56"
            ariaLabel="Skip to"
            value={skipTo}
            onChange={setSkipTo}
            options={skip.steps.map((k) => ({ value: k, label: stepNames?.[k] ?? k }))}
          />
          <Button variant="secondary" loading={busy === "skip"} disabled={!!busy} onClick={() => skipAhead(skipTo)}>Skip</Button>
          <Button variant="ghost" disabled={!!busy} onClick={() => setSkipTo(null)}>Cancel</Button>
        </div>
      )}

      {/* Hint row for the first action */}
      {actions[0]?.hint && !hideTip && (
        <p className="text-xs text-muted-foreground leading-snug">
          <span className="font-medium">Tip:</span> {actions[0].hint}
        </p>
      )}

      {/* Outcome panel — checklist when prereq fails */}
      {outcome?.kind === "needs_action" && (
        <div className="rounded-xl border-2 border-amber-300 bg-amber-50/70 p-4">
          <div className="flex items-start gap-3 mb-3">
            <div className="size-9 rounded-lg bg-amber-100 grid place-items-center flex-shrink-0">
              <AlertTriangle className="size-4 text-amber-700" />
            </div>
            <div>
              <div className="text-sm font-semibold text-amber-900">
                Before moving on, complete these
              </div>
              <p className="text-xs text-amber-800/90 mt-0.5">
                The CRM needs the underlying record on file before it can
                advance the stage. Click any item below to finish it.
              </p>
            </div>
          </div>
          <ul className="space-y-2">
            {outcome.items.map((p, i) => (
              <li
                key={i}
                className={`flex items-start gap-2.5 rounded-lg p-2.5 border ${
                  p.satisfied
                    ? "bg-emerald-50/60 border-emerald-200"
                    : "bg-white border-amber-200"
                }`}
              >
                {p.satisfied ? (
                  <CheckCircle2 className="size-4 text-emerald-600 mt-0.5 flex-shrink-0" />
                ) : (
                  <Circle className="size-4 text-amber-600 mt-0.5 flex-shrink-0" />
                )}
                <div className="flex-1 min-w-0">
                  <div
                    className={`text-sm ${
                      p.satisfied ? "text-emerald-900 line-through" : "text-foreground"
                    }`}
                  >
                    {p.label}
                  </div>
                  {!p.satisfied && p.hint && (
                    <div className="text-2xs text-muted-foreground mt-0.5 leading-snug">
                      {p.hint}
                    </div>
                  )}
                </div>
                {!p.satisfied && p.cta && (
                  isMeetingHref(p.cta.href) ? (
                    <button
                      type="button"
                      onClick={() => setMeetingModalOpen(true)}
                      className="btn-secondary text-xs whitespace-nowrap inline-flex items-center gap-1"
                    >
                      {p.cta.label}
                      <ChevronRight className="size-3" />
                    </button>
                  ) : isCompleteMeetingHref(p.cta.href) ? (
                    <button
                      type="button"
                      onClick={() => setCompleteMeetingOpen(true)}
                      className="btn-secondary text-xs whitespace-nowrap inline-flex items-center gap-1"
                    >
                      Mark completed here
                      <ChevronRight className="size-3" />
                    </button>
                  ) : (
                    <a
                      href={p.cta.href}
                      className="btn-secondary text-xs whitespace-nowrap inline-flex items-center gap-1"
                    >
                      {p.cta.label}
                      <ChevronRight className="size-3" />
                    </a>
                  )
                )}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => setOutcome(null)}
            className="mt-3 text-xs text-amber-800 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Sent panel — shows the copyable link so the advisor can send it
          however they want (WhatsApp, email, SMS). No auto-launch. */}
      {outcome?.kind === "sent" && (
        <SentPanel outcome={outcome} onDismiss={() => setOutcome(null)} />
      )}

      {/* Error panel — transport failure checking prerequisites */}
      {outcome?.kind === "error" && (
        <div className="rounded-xl border-2 border-rose-300 bg-rose-50/70 p-4">
          <div className="flex items-start gap-3">
            <div className="size-9 rounded-lg bg-rose-100 grid place-items-center flex-shrink-0">
              <AlertTriangle className="size-4 text-rose-700" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-rose-900">Couldn’t check this step</div>
              <p className="text-xs text-rose-800/90 mt-0.5">{outcome.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setOutcome(null)}
              className="text-xs text-rose-800 hover:underline flex-shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Zoho CRM Blueprint Transition Dialog */}
      {transitioningAction && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm flex items-start sm:items-center justify-center z-50 p-4 overflow-y-auto">
          <div className="bg-card border border-border rounded-xl max-w-md w-full shadow-2xl text-foreground flex flex-col max-h-[90vh] my-auto">
            <div className="flex items-center gap-2 border-b border-border p-6 pb-3 shrink-0">
              <Sparkles className="size-5 text-brand-cyan animate-pulse" />
              <h3 className="font-bold text-base text-foreground">
                Transition: {transitioningAction.label}
              </h3>
            </div>
            <div className="overflow-y-auto p-6 pt-4 space-y-4 flex-1">{/* scrollable body — fixes cut-off submit on short viewports */}

            <p className="text-xs text-muted-foreground">
              Please complete the required details to transition the lead to{" "}
              <strong className="text-foreground">
                {transitioningAction.targetStage.replace(/_/g, " ")}
              </strong>.
            </p>

            {/* Dynamic Required Fields */}
            {missingFields.length > 0 && (
              <div className="space-y-3 border-t border-b border-border py-3">
                <div className="text-2xs font-bold uppercase tracking-wider text-brand-cyan">
                  Required Information
                </div>
                {missingFields.map((f) => (
                  <div key={f.key} className="space-y-1">
                    <label className="text-xs text-foreground font-medium">
                      {f.label} <span className="text-rose-500">*</span>
                    </label>
                    {f.type === "select" ? (
                      <select
                        required
                        value={fieldValues[f.key] ?? ""}
                        onChange={(e) =>
                          setFieldValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                        }
                        className="input-base text-xs w-full"
                      >
                        <option value="">— choose —</option>
                        {f.options?.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type={f.type}
                        required
                        value={fieldValues[f.key] ?? ""}
                        onChange={(e) =>
                          setFieldValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                        }
                        placeholder={`Enter ${f.label.toLowerCase()}`}
                        className="input-base text-xs w-full"
                      />
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Next-touch date — required for the loop stages; schedules a
                reminder task for the lead owner so parked leads never go silent. */}
            {NEXT_TOUCH_STAGES.has(transitioningAction.targetStage) && (
              <div className="space-y-1.5 border-t border-b border-border py-3">
                <label className="text-xs text-foreground font-medium">
                  {transitioningAction.targetStage === "contact_in_future" ? "Resurface on" : "Call back on"}{" "}
                  <span className="text-rose-500">*</span>
                </label>
                {transitioningAction.targetStage === "contact_in_future" && (
                  <div className="flex gap-1.5">
                    {[30, 60, 90].map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => setCallBackAt(toLocalInput(Date.now() + days * 86400000))}
                        className="rounded-md border border-border px-2 py-0.5 text-2xs hover:bg-accent"
                      >
                        +{days}d
                      </button>
                    ))}
                  </div>
                )}
                <DateTimeField
                  required
                  value={callBackAt}
                  onChange={(e) => setCallBackAt(e.target.value)}
                  className="input-base text-xs w-full"
                />
                <p className="text-2xs text-muted-foreground">
                  We&apos;ll create a reminder task for the lead owner at this time so it doesn&apos;t slip.
                </p>
                {transitioningAction.targetStage === "call_not_connected" && notConnectedCount != null && notConnectedCount >= 2 && (
                  <div className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-2xs text-amber-800 flex items-start gap-1.5">
                    <AlertTriangle className="size-3 mt-0.5 shrink-0" />
                    <span>
                      This will be attempt #{notConnectedCount + 1} with no connection. Consider <strong>Long-term Nurture</strong> or
                      closing as <strong>Unreachable</strong> instead of chasing a dead number.
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Lost reason — required when closing a lead as Not Qualified. */}
            {transitioningAction.targetStage === "not_qualified" && (
              <div className="space-y-1 border-t border-b border-border py-3">
                <label className="text-xs text-foreground font-medium">
                  Why is this lead being closed? <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={lostReason}
                  onChange={(e) => setLostReason(e.target.value)}
                  className="input-base text-xs w-full"
                >
                  <option value="">— choose a reason —</option>
                  {LOST_REASONS.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
                <p className="text-2xs text-muted-foreground">
                  Captured for win/loss analytics.
                </p>
              </div>
            )}

            {/* Fresh KYC — which KYC the client will do; the task is named after it. */}
            {transitioningAction.targetStage === "kyc_registered" && (
              <fieldset className="space-y-2">
                <legend className="text-xs text-foreground font-medium">
                  Which KYC does the client want? <span className="text-rose-500">*</span>
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  {(Object.keys(KYC_MODES) as KycMode[]).map((m) => (
                    <label
                      key={m}
                      className={`cursor-pointer rounded-lg border p-3 text-xs transition ${
                        kycMode === m ? "border-primary bg-primary/5 ring-1 ring-primary/30" : "border-border hover:bg-secondary/50"
                      }`}
                    >
                      <input type="radio" name={`${uid}-kyc-mode`} value={m} checked={kycMode === m} onChange={() => setKycMode(m)} className="sr-only" />
                      <span className="block font-semibold text-foreground">{KYC_MODES[m].label}</span>
                      <span className="mt-0.5 block text-muted-foreground">{KYC_MODES[m].hint}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {/* Task assignee + due date — required for task-creating transitions;
                auto-creates a pre-filled task and notifies the assignee. */}
            {TASK_ON_TRANSITION[transitioningAction.targetStage] && (
              <div className="space-y-2.5 border-t border-b border-border py-3">
                <div className="text-2xs font-bold uppercase tracking-wider text-brand-cyan">Create &amp; assign task</div>
                <div className="space-y-1">
                  <label className="text-xs text-foreground font-medium">
                    Assign task to <span className="text-rose-500">*</span>
                  </label>
                  <SelectField
                    value={taskAssigneeId}
                    onChange={(e) => setTaskAssigneeId(e.target.value)}
                    className="w-full"
                    aria-label="Assign task to"
                    placeholder={teamUsers.length ? "Select a team member…" : "Loading team…"}
                    options={teamUsers.map((u) => ({ value: u.id, label: u.name }))}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor={`${uid}-due-by-date-amp-time`} className="text-xs text-foreground font-medium">Due by (date &amp; time)</label>
                  <DateTimeField id={`${uid}-due-by-date-amp-time`}
                    value={taskDueAt}
                    onChange={(e) => setTaskDueAt(e.target.value)}
                    className="input-base text-xs w-full"
                  />
                </div>
                <p className="text-2xs text-muted-foreground">
                  We&apos;ll create a high-priority task — &ldquo;{transitioningAction.targetStage === "kyc_registered" && kycMode
                    ? KYC_MODES[kycMode].title
                    : stepTaskTitle(transitioningAction.targetStage)}&rdquo; — assigned to them, and notify them.
                </p>
              </div>
            )}

            {/* UCC number — required for "UCC activated"; saved on the client. */}
            {transitioningAction.targetStage === "ucc_activated" && (
              <div className="space-y-1 border-t border-b border-border py-3">
                {flow === "wcfw" && (
                  <div className="dash-seg mb-2" role="group" aria-label="Which code">
                    {([["nse", "NSE IIN"], ["mfu", "MFU CAN"], ["bse", "BSE UCC"]] as const).map(([k, l]) => (
                      <button key={k} type="button" aria-pressed={codePlatform === k} onClick={() => setCodePlatform(k)}>
                        {l}
                      </button>
                    ))}
                  </div>
                )}
                <label htmlFor="journey-code-number" className="text-xs text-foreground font-medium">
                  {flow === "wcfw" ? (codePlatform === "nse" ? "IIN" : codePlatform === "mfu" ? "CAN" : "UCC") : codeName} number <span className="text-rose-500">*</span>
                </label>
                <input
                  id="journey-code-number"
                  type="text"
                  required
                  value={uccNumber}
                  onChange={(e) => setUccNumber(e.target.value)}
                  placeholder="e.g. 1234567"
                  className="input-base text-xs w-full"
                />
                <p className="text-2xs text-muted-foreground">
                  We'll save this {codeName} on the client's profile.
                </p>
              </div>
            )}

            {/* Mandate details — required for "Mandate Activated". */}
            {transitioningAction.targetStage === "mandate_activated" && (
              <div className="space-y-3 border-t border-b border-border py-3">
                <div className="text-2xs font-bold uppercase tracking-wider text-brand-cyan">
                  Mandate details
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-foreground font-medium">
                    Bank account <span className="text-rose-500">*</span>
                  </label>
                  {mandateBanks.length > 0 ? (
                    <select
                      value={mandateBankIdx}
                      onChange={(e) => setMandateBankIdx(e.target.value)}
                      className="input-base text-xs w-full"
                    >
                      <option value="">— select bank —</option>
                      {mandateBanks.map((b, i) => (
                        <option key={i} value={String(i)}>
                          {[b.bankName, b.accountMasked, b.ifsc].filter(Boolean).join(" · ") || `Account ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={mandateBankName}
                      onChange={(e) => setMandateBankName(e.target.value)}
                      placeholder="Bank name"
                      className="input-base text-xs w-full"
                    />
                  )}
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-foreground font-medium">
                    Mandate amount (₹) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={mandateAmount}
                    onChange={(e) => setMandateAmount(e.target.value)}
                    placeholder="e.g. 25000"
                    className="input-base text-xs w-full"
                  />
                  <p className="text-2xs text-muted-foreground">
                    Max amount the NACH / e-mandate authorises per debit.
                  </p>
                </div>
                <div className="space-y-1">
                  <label htmlFor={`${uid}-mandate-reference-umrn-approval-no`} className="text-xs text-foreground font-medium">
                    Mandate reference / UMRN (approval no.)
                  </label>
                  <input id={`${uid}-mandate-reference-umrn-approval-no`}
                    type="text"
                    value={mandateRef}
                    onChange={(e) => setMandateRef(e.target.value)}
                    placeholder="e.g. HDFC6100000012345"
                    className="input-base text-xs w-full"
                  />
                  <p className="text-2xs text-muted-foreground">
                    Marks the mandate Active on the client's profile.
                  </p>
                </div>
              </div>
            )}

            {error && (
              <div className="text-xs text-rose-500 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2.5 flex items-start gap-1.5">
                <AlertTriangle className="size-3.5 mt-0.5" /> {error}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setTransitioningAction(null);
                  setCallBackAt("");
                  setLostReason("");
                  setTaskAssigneeId("");
                  setKycMode("");
                  setTaskDueAt("");
                  setMandateBanks([]);
                  setMandateBankIdx("");
                  setMandateBankName("");
                  setMandateAmount("");
                  setMandateRef("");
                  setError(null);
                }}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCompleteTransition}
                disabled={submitting}
                className="btn-primary text-xs bg-brand-cyan hover:bg-brand-cyan-deep text-white font-semibold flex items-center gap-1"
              >
                {submitting ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="size-3.5" />
                )}
                Save & Transition
              </button>
            </div>
            </div>{/* /scrollable body */}
          </div>
        </div>,
        document.body,
      )}

      {/* Schedule-meeting popup — pre-filled with this lead, closes on success.
          The smart auto-advance (meeting created → appointment_scheduled) moves
          the blueprint, so we just refresh. */}
      <ScheduleMeetingModal
        open={meetingModalOpen}
        onClose={() => setMeetingModalOpen(false)}
        preselectedLeadId={leadId}
        preselectedCategory="follow_up"
        onSuccess={() => {
          setMeetingModalOpen(false);
          router.refresh();
          window.dispatchEvent(new CustomEvent("blueprint:refresh"));
          onAfterAdvance?.();
        }}
      />

      {/* Complete-meeting popup — mark the lead's scheduled meeting completed
          inline; completing it auto-advances the blueprint to Meeting Done. */}
      <CompleteMeetingModal
        open={completeMeetingOpen}
        leadId={leadId}
        onClose={() => setCompleteMeetingOpen(false)}
        onSuccess={() => {
          setCompleteMeetingOpen(false);
          setOutcome(null);
          router.refresh();
          window.dispatchEvent(new CustomEvent("blueprint:refresh"));
          onAfterAdvance?.();
        }}
      />
    </div>
  );
}

function SentPanel({
  outcome,
  onDismiss,
}: {
  outcome: Extract<Outcome, { kind: "sent" }>;
  onDismiss: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const ok = outcome.ok !== false;
  const c = ok
    ? { border: "border-emerald-300", bg: "bg-emerald-50/70", chip: "bg-emerald-100", icon: "text-emerald-700", title: "text-emerald-900", body: "text-emerald-800/90", link: "text-emerald-800" }
    : { border: "border-amber-300", bg: "bg-amber-50/70", chip: "bg-amber-100", icon: "text-amber-700", title: "text-amber-900", body: "text-amber-800/90", link: "text-amber-800" };

  async function copyLink() {
    if (!outcome.url) return;
    try {
      await navigator.clipboard.writeText(outcome.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked — the input is still selectable as a fallback */
    }
  }

  return (
    <div className={`rounded-xl border-2 ${c.border} ${c.bg} p-4`}>
      <div className="flex items-start gap-3">
        <div className={`size-9 rounded-lg ${c.chip} grid place-items-center flex-shrink-0`}>
          {ok ? <CheckCircle2 className={`size-4 ${c.icon}`} /> : <AlertTriangle className={`size-4 ${c.icon}`} />}
        </div>
        <div className="flex-1 min-w-0">
          <div className={`text-sm font-semibold ${c.title}`}>{ok ? "Document link ready" : "Couldn’t auto-send — copy the link below"}</div>
          <p className={`text-xs ${c.body} mt-0.5`}>{outcome.message}</p>
        </div>
        <button type="button" onClick={onDismiss} className={`text-xs ${c.link} hover:underline flex-shrink-0`}>
          Dismiss
        </button>
      </div>

      {/* Copyable secure link — the advisor sends it however they prefer. */}
      {outcome.url && (
        <div className="mt-3 space-y-2">
          <div className="flex gap-2">
            <input
              readOnly
              value={outcome.url}
              onClick={(e) => (e.target as HTMLInputElement).select()}
              className="flex-1 border border-border rounded-md px-2 py-1.5 text-xs font-mono bg-white text-foreground min-w-0"
            />
            <button
              type="button"
              onClick={copyLink}
              className="rounded-md border border-border bg-white px-2.5 text-xs flex items-center gap-1 hover:bg-secondary text-foreground flex-shrink-0"
            >
              <Copy className="size-3" /> {copied ? "Copied!" : "Copy"}
            </button>
          </div>
          {outcome.waMeUrl && (
            <a
              href={outcome.waMeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`text-xs ${c.link} underline inline-flex items-center gap-1 font-medium`}
            >
              📲 Open in WhatsApp <ExternalLink className="size-3" />
            </a>
          )}
        </div>
      )}
    </div>
  );
}

/** Format an epoch-ms into a `datetime-local` value (YYYY-MM-DDTHH:mm) at 10:00
 *  local — the default next-touch reminder time. */
function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T10:00`;
}

/** Steps that move in one click, with no "Transition notes" pop-up — the click
 *  itself is the record (KYC Validated also sets the client's KYC status). The
 *  Online / Physical KYC question belongs to a FRESH KYC (kyc_registered).
 *  Risk Profile Done: the client's submitted questionnaire is the record. */
const NO_NOTES_STAGES = new Set(["kyc_validated", "risk_profiled"]);

/**
 * "Create Proposal" says what the click will do once a proposal exists: a
 * draft is opened to be sent, a sent one is opened to look at.
 */
function proposalAware(
  a: StageAction,
  p: { id: string; number: string; status: string } | null | undefined,
): StageAction {
  if (a.behaviour.kind !== "proposal" || a.behaviour.step !== "create_or_send" || !p) return a;
  if (p.status === "rejected" || p.status === "expired") return a;
  if (p.status === "draft" || p.status === "ready") {
    return {
      ...a,
      label: "Send Proposal",
      hint: `Proposal ${p.number} is ready. Open it and send it to the client by email or WhatsApp — the journey moves to Proposal Sent.`,
    };
  }
  return { ...a, label: "Open Proposal", tone: "secondary", hint: `Proposal ${p.number} is with the client.` };
}

function toneClass(tone: StageAction["tone"]): string {
  switch (tone) {
    case "primary":
      return "btn-primary";
    case "success":
      return "btn-primary !bg-emerald-600 hover:!bg-emerald-700";
    case "danger":
      return "btn-secondary !text-rose-700 !border-rose-300 hover:!bg-rose-50";
    case "secondary":
    default:
      return "btn-secondary";
  }
}
