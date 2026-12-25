/**
 * Step actions — what each step of an opportunity's journey asks for, as the
 * lead journey does (the firm's request of 2026-10-17: "when I click on any
 * stage it is not asking for anything — like schedule meeting, follow up").
 *
 * Every action records what it captured (`client_opportunities.step_details`,
 * by stage key; migration 0250), and then moves the journey through advanceOpportunity — so the compliance gates and the
 * automatic skips apply exactly as they do to "Move to". An action can also
 * set the next follow-up (setFollowUp: the follow-up IS a task).
 *
 *   identified        log_call (spoke → Discussion; no answer → stays, follow-up)
 *                     schedule_meeting (the meeting is created by the Meetings
 *                     API first; it is linked here and the journey moves on)
 *   discussion        meeting_done (completes the linked meeting), reschedule
 *                     (the meeting is moved by the Meetings API), log_call
 *   proposal          quote_shared (a quote given outside the CRM)
 *   accepted          record_acceptance
 *   mf_transaction    order_placed        (amount, date, order number) → review
 *   ins_*             form_submitted · underwriting_cleared · policy_issued
 *   gen_executed      executed
 *   back-office steps assign_ops: a task for an operations person, due on a
 *                     date; it closes when the step is done or the opportunity
 *                     closes (meta.opportunityStepOf — not the follow-up)
 *   any step          move: done on a date, then the next step
 *
 * Insurance journeys (flag "insuranceJourneys", stages.ts / insurance-steps.ts):
 *   gi/li_documents   docs_requested (the upload link was sent; stays) · docs_received
 *   gi_quotation      quotes_ready (one to three insurer quotes)
 *   gi_review         quote_chosen (the client picks one of them)
 *   gi_boe            proposal_ready
 *   gi_payment        payment_collected (mode, amount, date — required)
 *   gi_insurer        policy_issued (the policy is recorded on the client) · declined
 *   gi_verify         policy_verified (an excess premium → a refund task)
 *   gi_sent           policy_sent (the policy PDF uploaded to the client's documents) → won
 *   li_quotation      quote_eligibility
 *   li_submitted      proposal_submitted (LIC online / offline or the private insurer)
 *   li_medicals       medicals_done
 *   li_decision       policy_issued · declined (refund task) · withdrawn · postponed (Later)
 *   li_post_issue     post_issue_done (data entry, app registration) → won
 *   any of them       move_back: one step back, logged
 *
 * No notes box on any of them (the firm's rule for journey pop-ups).
 */

import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { clientOpportunities, reviewMeetings, tasks, type ClientOpportunity } from "@/db/schema";
import { getClientHealth } from "@/lib/metrics/health";
import { ensureInstanceFor } from "@/lib/blueprints/poly-engine";
import { recordAudit } from "@/lib/audit";
import { actAs } from "@/lib/tasks/history";
import { formatDate, formatMoney } from "@/lib/format";
import { productLabel } from "./products";
import { journeyOf, previousFor, stageName } from "./stages";
import { advanceOpportunity, setFollowUp, type Actor, type Prerequisite } from "./journey";
import { transitionPoly } from "@/lib/blueprints/poly-engine";
import { createRefundTask, recordJourneyPolicy } from "./insurance-steps";
import { parkOpportunity } from "./later";
import { POST_ISSUE_CHECKS, POST_ISSUE_REQUIRED, VERIFY_CHECKS } from "./insurance-journey-data";
import { openSubTasksAsTasks } from "@/lib/tasks/carry-sub-tasks";

export const STEP_ACTIONS = [
  "log_call", "schedule_meeting", "reschedule_meeting", "meeting_done", "quote_shared", "record_acceptance",
  "assign_ops", "order_placed",
  "form_submitted", "underwriting_cleared", "policy_issued", "executed", "move",
  // Insurance journeys
  "docs_requested", "docs_received", "quotes_ready", "quote_chosen", "proposal_ready", "payment_collected",
  "policy_verified", "policy_sent", "quote_eligibility", "proposal_submitted", "medicals_done",
  "declined", "withdrawn", "postponed", "post_issue_done", "move_back",
] as const;
export type StepAction = (typeof STEP_ACTIONS)[number];

export type StepInput = {
  action: StepAction;
  /** YYYY-MM-DD — when the thing happened (call, meeting held, accepted …). */
  on?: string | null;
  outcome?: "spoke" | "no_answer" | null;
  meetingId?: string | null;
  assigneeId?: string | null;
  dueOn?: string | null;
  amount?: number | null;
  orderNo?: string | null;
  formNo?: string | null;
  policyNo?: string | null;
  /** YYYY-MM-DD — the next follow-up, when the opportunity stays open. */
  followUpOn?: string | null;
  // ── Insurance journeys ──
  /** How the document link went out (the card sends it, then records this). */
  channel?: "whatsapp" | "email" | "both" | "self" | null;
  quotes?: Array<{ insurer: string; plan?: string | null; premium?: number | null; sumAssured?: number | null }> | null;
  quoteIndex?: number | null;
  insurer?: string | null;
  plan?: string | null;
  policyType?: string | null;
  premium?: number | null;
  sumAssured?: number | null;
  frequency?: string | null;
  startOn?: string | null;
  renewalOn?: string | null;
  maturityOn?: string | null;
  termYears?: number | null;
  payTermYears?: number | null;
  payMode?: "cash" | "online" | "cheque" | "ecs" | null;
  reference?: string | null;
  route?: "lic_online" | "lic_offline" | "private" | null;
  tests?: string[] | null;
  checks?: string[] | null;
  refundAmount?: number | null;
  reason?: string | null;
  revisitOn?: string | null;
  documentId?: string | null;
};

export type StepResult =
  | { ok: true; stage: string; moved: boolean; skipped: string[] }
  | { ok: false; error: string; blocked?: Prerequisite[]; status: number };

/** Back-office steps whose work can be handed to an operations person. */
export const OPS_STEPS: Record<string, string> = {
  mf_transaction: "Place the order",
  ins_proposal_form: "Submit the proposal form",
  ins_underwriting: "Track underwriting / medicals",
  gen_executed: "Execute the investment",
  gi_quotation: "Prepare the quotation",
  gi_boe: "Fill the proposal",
  gi_insurer: "Follow the insurer",
  gi_verify: "Verify the policy",
  li_submitted: "Submit the proposal",
  li_medicals: "Arrange the medicals",
  li_decision: "Follow the insurer",
  li_post_issue: "Data entry & app registration",
};

/** Which stage each action belongs to (`move` and `assign_ops` are checked apart). */
const ACTION_STAGES: Record<Exclude<StepAction, "move" | "assign_ops" | "move_back">, string[]> = {
  log_call: ["identified", "discussion"],
  schedule_meeting: ["identified", "discussion"],
  reschedule_meeting: ["discussion"],
  meeting_done: ["discussion"],
  quote_shared: ["proposal"],
  record_acceptance: ["accepted"],
  order_placed: ["mf_transaction"],
  form_submitted: ["ins_proposal_form"],
  underwriting_cleared: ["ins_underwriting"],
  policy_issued: ["ins_issued", "gi_insurer", "li_decision"],
  executed: ["gen_executed"],
  docs_requested: ["gi_documents", "li_documents"],
  docs_received: ["gi_documents", "li_documents"],
  quotes_ready: ["gi_quotation"],
  quote_chosen: ["gi_review"],
  proposal_ready: ["gi_boe"],
  payment_collected: ["gi_payment"],
  policy_verified: ["gi_verify"],
  policy_sent: ["gi_sent"],
  quote_eligibility: ["li_quotation"],
  proposal_submitted: ["li_submitted"],
  medicals_done: ["li_medicals"],
  declined: ["gi_insurer", "li_decision"],
  withdrawn: ["li_decision"],
  postponed: ["li_decision"],
  post_issue_done: ["li_post_issue"],
};

const PAY_MODES: Record<string, string> = { cash: "cash", online: "online", cheque: "cheque", ecs: "ECS / auto-debit" };
const ROUTES: Record<string, string> = { lic_online: "LIC — online", lic_offline: "LIC — offline", private: "private insurer's software" };
const money = (n: number | null | undefined) => (n != null && n > 0 ? formatMoney(n) : null);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const istToday = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
const fail = (error: string, status = 400): StepResult => ({ ok: false, error, status });

async function loadOpp(tx: Tx, tenantId: string, id: string): Promise<ClientOpportunity | null> {
  const [opp] = await tx.select().from(clientOpportunities)
    .where(and(eq(clientOpportunities.tenantId, tenantId), eq(clientOpportunities.id, id))).limit(1);
  return opp ?? null;
}

/** Keep what a step recorded, under its stage key. */
async function remember(tx: Tx, opp: ClientOpportunity, stage: string, details: Record<string, unknown>, actor: Actor) {
  const clean = Object.fromEntries(Object.entries(details).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  await tx.execute(sql`
    UPDATE client_opportunities
       SET step_details = COALESCE(step_details, '{}'::jsonb)
             || jsonb_build_object(${stage}::text,
                  COALESCE(step_details -> ${stage}, '{}'::jsonb) || ${JSON.stringify({ ...clean, by: actor.userId, at: new Date().toISOString() })}::jsonb),
           updated_at = now()
     WHERE id = ${opp.id}::uuid AND tenant_id = ${opp.tenantId}::uuid
  `);
}

/** The step's hand-off tasks end when the step is done. */
async function closeStepTasks(tx: Tx, opp: ClientOpportunity, stage: string, actorUserId: string) {
  const ended = (await tx.execute(sql`
    UPDATE tasks SET status = 'completed', completed_at = now(), updated_at = now()
     WHERE tenant_id = ${opp.tenantId}::uuid AND meta ->> 'opportunityStepOf' = ${opp.id}
       AND meta ->> 'opportunityStep' = ${stage} AND status IN ('open', 'in_progress', 'blocked')
    RETURNING id::text AS id
  `)).rows as { id: string }[];
  await openSubTasksAsTasks(tx, { tenantId: opp.tenantId, taskIds: ended.map((t) => t.id), actorUserId });
}

export async function runStepAction(tx: Tx, actor: Actor, id: string, input: StepInput): Promise<StepResult> {
  const opp = await loadOpp(tx, actor.tenantId, id);
  if (!opp) return fail("Opportunity not found", 404);
  if (opp.status !== "open") return fail(`This opportunity is already ${opp.status}.`, 409);
  const inst = await ensureInstanceFor(tx, actor.tenantId, "opportunity", opp.id);
  const stage = inst.currentStageKey;

  const on = input.on && DAY.test(input.on) ? input.on : istToday();
  if (on > istToday() && input.action !== "assign_ops") return fail("That date is in the future.");
  if (input.followUpOn && (!DAY.test(input.followUpOn) || input.followUpOn < istToday())) {
    return fail("Pick a follow-up date from today on.");
  }
  if (input.action === "assign_ops") {
    if (!OPS_STEPS[stage]) return fail(`"${stageName(stage)}" is not a step to hand to operations.`, 409);
  } else if (input.action === "move_back") {
    if (!previousFor(opp, stage)) return fail(`There is no step to go back to from "${stageName(stage)}".`, 409);
  } else if (input.action !== "move" && !ACTION_STAGES[input.action].includes(stage)) {
    return fail(`That is not something to do at "${stageName(stage)}".`, 409);
  }

  const client = ((await tx.execute(sql`
    SELECT name FROM investors WHERE id = ${opp.investorId}::uuid AND tenant_id = ${opp.tenantId}::uuid
  `)).rows[0] as { name: string } | undefined)?.name ?? "client";
  const product = productLabel(opp.product);

  /** Move on with a history remark; then the follow-up, when it stays open. */
  const move = async (remarks: string, details: Record<string, unknown> = {}, followUpOn = input.followUpOn): Promise<StepResult> => {
    await remember(tx, opp, stage, { action: input.action, on, ...details }, actor);
    const r = await advanceOpportunity(tx, actor, opp.id, { remarks });
    if (!r.ok) return r;
    await closeStepTasks(tx, opp, stage, actor.userId);
    if (followUpOn && r.stage !== "won" && r.stage !== "lost") {
      const fresh = await loadOpp(tx, actor.tenantId, opp.id);
      if (fresh && fresh.status === "open") await setFollowUp(tx, actor, fresh, followUpOn);
    }
    return { ok: true, stage: r.stage, moved: true, skipped: r.skipped };
  };
  /** Stay on the step: record it, and set the follow-up. */
  const stay = async (details: Record<string, unknown>, audit: string, followUpOn = input.followUpOn): Promise<StepResult> => {
    await remember(tx, opp, stage, { action: input.action, ...details }, actor);
    if (followUpOn) await setFollowUp(tx, actor, opp, followUpOn);
    await recordAudit(tx, {
      tenantId: opp.tenantId, actorUserId: actor.userId, action: `opportunity.${audit}`,
      entityType: "opportunity", entityId: opp.id, after: { stage, ...details, followUpOn: followUpOn ?? null },
    } as any);
    return { ok: true, stage, moved: false, skipped: [] };
  };

  switch (input.action) {
    case "log_call": {
      if (input.outcome === "no_answer") {
        if (!input.followUpOn) return fail("Pick when to try again.");
        return stay({ on, outcome: "no_answer" }, "call_no_answer");
      }
      // Spoke to the client: that IS their last contact (as logging the call
      // in Activities is). Never moves the date backwards.
      await stampClientContact(tx, opp.tenantId, opp.investorId, on);
      if (stage === "discussion") return stay({ on, outcome: "spoke" }, "call_logged");
      return move(`Spoke to the client on the call, ${formatDate(on)}`, { outcome: "spoke" });
    }

    case "schedule_meeting":
    case "reschedule_meeting": {
      if (!input.meetingId) return fail("Schedule the meeting first.");
      const m = (await tx.execute(sql`
        SELECT id, meeting_date, investor_id FROM review_meetings
         WHERE id = ${input.meetingId}::uuid AND tenant_id = ${opp.tenantId}::uuid
      `)).rows[0] as { id: string; meeting_date: string | Date; investor_id: string | null } | undefined;
      if (!m || m.investor_id !== opp.investorId) return fail("That meeting is not with this client.", 404);
      const when = new Date(m.meeting_date);
      const day = new Date(when.getTime() + 5.5 * 36e5).toISOString().slice(0, 10);
      await tx.update(clientOpportunities).set({ meetingId: m.id, updatedAt: new Date() } as any)
        .where(eq(clientOpportunities.id, opp.id));
      // The meeting day is the next follow-up unless one was picked.
      const followUpOn = input.followUpOn ?? (day >= istToday() ? day : null);
      const at = `${formatDate(when)} ${new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(when)}`;
      if (stage === "identified") {
        return move(`Meeting scheduled for ${at}`, { meetingId: m.id, meetingAt: when.toISOString() }, followUpOn);
      }
      return stay({ meetingId: m.id, meetingAt: when.toISOString() },
        input.action === "schedule_meeting" ? "meeting_scheduled" : "meeting_rescheduled", followUpOn);
    }

    case "meeting_done": {
      // Move first: completing the meeting also nudges an opportunity still on
      // "discussion" (onOpportunityMeetingCompleted), which must not run twice.
      const r = await move(`Meeting held on ${formatDate(on)}`, { meetingId: opp.meetingId ?? null });
      if (r.ok && opp.meetingId) await completeOpportunityMeeting(tx, actor, opp.meetingId, on);
      return r;
    }

    case "quote_shared":
      return move(`Quote shared with the client on ${formatDate(on)}, outside the CRM`);

    case "record_acceptance":
      return move(`Client accepted on ${formatDate(on)}`);

    case "assign_ops": {
      if (!input.assigneeId) return fail("Pick who does it.");
      if (!input.dueOn || !DAY.test(input.dueOn) || input.dueOn < istToday()) return fail("Pick a due date from today on.");
      const who = (await tx.execute(sql`
        SELECT name FROM users WHERE id = ${input.assigneeId}::uuid AND tenant_id = ${opp.tenantId}::uuid AND status = 'active'
      `)).rows[0] as { name: string } | undefined;
      if (!who) return fail("That person is not an active team member.");
      await tx.insert(tasks).values({
        tenantId: opp.tenantId, subjectType: "investor", subjectId: opp.investorId, relatedInvestorId: opp.investorId,
        type: "follow_up", title: `${OPS_STEPS[stage]} — ${client} (${product})`,
        priority: "high", status: "open", assigneeId: input.assigneeId, department: "operations",
        dueAt: new Date(`${input.dueOn}T18:00:00+05:30`), createdById: actor.userId,
        meta: { opportunityStepOf: opp.id, opportunityStep: stage },
      } as any);
      return stay({ assigneeId: input.assigneeId, assigneeName: who.name, dueOn: input.dueOn }, "step_assigned");
    }

    case "order_placed": {
      if (!(input.amount != null && input.amount > 0)) return fail("Enter the amount.");
      const no = (input.orderNo ?? "").trim();
      return move(`Order placed on ${formatDate(on)}: ${formatMoney(input.amount)}${no ? `, order no. ${no}` : ""}`,
        { amount: input.amount, orderNo: no || null });
    }

    case "form_submitted": {
      const no = (input.formNo ?? "").trim();
      return move(`Proposal form submitted on ${formatDate(on)}${no ? `, no. ${no}` : ""}`, { formNo: no || null });
    }

    case "underwriting_cleared":
      return move(`Underwriting cleared on ${formatDate(on)}`);

    case "policy_issued": {
      const no = (input.policyNo ?? "").trim();
      if (!no) return fail("Enter the policy number.");
      if (!journeyOf(opp)) return move(`Policy ${no} issued on ${formatDate(on)}`, { policyNo: no });
      // The insurance journeys record the policy on the client (insurance-steps.ts).
      const chosen = chosenQuote(opp);
      const pol = await recordJourneyPolicy(tx, actor, opp, {
        policyNo: no,
        insurer: (input.insurer ?? chosen?.insurer ?? "").trim(),
        plan: input.plan ?? chosen?.plan ?? null,
        policyType: input.policyType ?? "",
        premium: input.premium ?? chosen?.premium ?? null,
        sumAssured: input.sumAssured ?? chosen?.sumAssured ?? null,
        frequency: input.frequency ?? null,
        startOn: input.startOn ?? on,
        renewalOn: input.renewalOn ?? null,
        maturityOn: input.maturityOn ?? null,
        termYears: input.termYears ?? null,
        payTermYears: input.payTermYears ?? null,
      });
      return move(`Policy ${no} issued on ${formatDate(on)}${pol.created ? " — recorded on the client" : " — already on the client"}`,
        { policyNo: no, policyId: pol.id, insurer: input.insurer ?? chosen?.insurer ?? null, policyType: input.policyType ?? null });
    }

    case "docs_requested":
      // The card sent the upload link (or the RM shared it); this records when and how.
      return stay({ on, channel: input.channel ?? "self" }, "documents_requested");

    case "docs_received":
      return move(`Documents received on ${formatDate(on)}`);

    case "quotes_ready": {
      const quotes = (input.quotes ?? [])
        .map((q) => ({ insurer: (q.insurer ?? "").trim(), plan: q.plan?.trim() || null, premium: q.premium ?? null, sumAssured: q.sumAssured ?? null }))
        .filter((q) => q.insurer);
      if (!quotes.length) return fail("Enter at least one quote: the insurer and the premium.");
      if (quotes.some((q) => !(Number(q.premium) > 0))) return fail("Enter the premium of each quote.");
      return move(`${quotes.length} quote${quotes.length === 1 ? "" : "s"} prepared: ${quotes.map((q) => `${q.insurer} ${formatMoney(q.premium)}`).join(", ")}`,
        { quotes });
    }

    case "quote_chosen": {
      const quotes = quotesOf(opp);
      const q = input.quoteIndex != null ? quotes[input.quoteIndex] : null;
      if (!q) return fail("Pick the quote the client chose.");
      return move(`Client chose ${q.insurer}${q.plan ? ` — ${q.plan}` : ""}, ${formatMoney(q.premium)}`, { chosen: q });
    }

    case "proposal_ready":
      return move(`Proposal filled by the back office on ${formatDate(on)}`);

    case "payment_collected": {
      if (!(input.amount != null && input.amount > 0)) return fail("Enter the amount collected.");
      if (!input.payMode || !PAY_MODES[input.payMode]) return fail("Pick how the client paid.");
      const ref = (input.reference ?? "").trim();
      return move(`${formatMoney(input.amount)} collected by ${PAY_MODES[input.payMode]} on ${formatDate(on)}${ref ? `, ref. ${ref}` : ""}`,
        { amount: input.amount, payMode: input.payMode, reference: ref || null });
    }

    case "policy_verified": {
      const checks = (input.checks ?? []).filter((c) => VERIFY_CHECKS.some(([k]) => k === c));
      if (checks.length < VERIFY_CHECKS.length) return fail("Tick every check before marking the policy verified.");
      const refund = input.refundAmount != null && input.refundAmount > 0 ? input.refundAmount : null;
      if (refund) await createRefundTask(tx, actor, opp, client, refund, "excess premium");
      return move(`Policy verified on ${formatDate(on)}${refund ? `; excess ${formatMoney(refund)} to refund` : ""}`, { checks, refundAmount: refund });
    }

    case "policy_sent": {
      if (!input.documentId) return fail("Upload the policy PDF first.");
      const doc = (await tx.execute(sql`
        SELECT id, name FROM compliance_documents
         WHERE id = ${input.documentId}::uuid AND tenant_id = ${opp.tenantId}::uuid
           AND related_entity_type = 'investor' AND related_entity_id = ${opp.investorId}::uuid
      `)).rows[0] as { id: string; name: string } | undefined;
      if (!doc) return fail("That document is not on this client.", 404);
      return move(`Policy sent to the client on ${formatDate(on)} (${doc.name})`, { documentId: doc.id });
    }

    case "quote_eligibility": {
      const insurer = (input.insurer ?? "").trim();
      if (!insurer) return fail("Enter the insurer.");
      if (!(input.premium != null && input.premium > 0)) return fail("Enter the premium.");
      const q = { insurer, plan: input.plan?.trim() || null, premium: input.premium, sumAssured: input.sumAssured ?? null };
      return move(`Quotation: ${insurer}${q.plan ? ` — ${q.plan}` : ""}, ${formatMoney(q.premium)}${money(q.sumAssured) ? `, cover ${money(q.sumAssured)}` : ""}; eligible`,
        { chosen: q, quotes: [q] });
    }

    case "proposal_submitted": {
      if (!input.route || !ROUTES[input.route]) return fail("Pick LIC online, LIC offline or the private insurer.");
      const no = (input.formNo ?? "").trim();
      return move(`Proposal submitted (${ROUTES[input.route]}) on ${formatDate(on)}${no ? `, no. ${no}` : ""}`, { route: input.route, formNo: no || null });
    }

    case "medicals_done": {
      const tests = (input.tests ?? []).map((t) => String(t).trim()).filter(Boolean).slice(0, 12);
      if (!tests.length) return fail("Pick the tests done, or \"Not required\".");
      return move(`Medicals done on ${formatDate(on)}: ${tests.join(", ")}`, { tests });
    }

    case "declined":
    case "withdrawn": {
      const reason = (input.reason ?? "").trim() || (input.action === "declined" ? "Declined by the insurer" : "Client withdrew");
      const refund = input.refundAmount != null && input.refundAmount > 0 ? input.refundAmount : null;
      await remember(tx, opp, stage, { action: input.action, on, reason, refundAmount: refund }, actor);
      if (refund) await createRefundTask(tx, actor, opp, client, refund, input.action === "declined" ? "proposal declined" : "proposal withdrawn");
      const r = await advanceOpportunity(tx, actor, opp.id, { to: "lost", lostReason: reason, revisitOn: input.revisitOn ?? null });
      if (!r.ok) return r;
      return { ok: true, stage: "lost", moved: true, skipped: [] };
    }

    case "postponed": {
      if (!input.revisitOn) return fail("Pick when to take it up again.");
      try {
        await parkOpportunity(tx, actor, opp, { revisitOn: input.revisitOn, reason: (input.reason ?? "").trim() || "Proposal postponed by the insurer" });
      } catch (e) {
        return fail((e as Error).message, (e as { status?: number }).status ?? 400);
      }
      await remember(tx, opp, stage, { action: "postponed", on, revisitOn: input.revisitOn }, actor);
      return { ok: true, stage, moved: false, skipped: [] };
    }

    case "post_issue_done": {
      const checks = (input.checks ?? []).filter((c) => POST_ISSUE_CHECKS.some(([k]) => k === c));
      if (POST_ISSUE_REQUIRED.some((k) => !checks.includes(k))) {
        return fail("Data entry and the policy with the client must be done.");
      }
      const labels = POST_ISSUE_CHECKS.filter(([k]) => checks.includes(k)).map(([, l]) => l.toLowerCase());
      return move(`Post-issue done on ${formatDate(on)}: ${labels.join(", ")}`, { checks });
    }

    case "move_back": {
      const back = previousFor(opp, stage)!;
      const r = await transitionPoly(tx, opp.tenantId, "opportunity", opp.id, back, {
        actorUserId: actor.userId, remarks: `Moved back from ${stageName(stage)}`, finalStatus: "in_progress",
      });
      if (!r.ok) return fail((r as { reason?: string }).reason ?? "Could not move back", 409);
      await recordAudit(tx, {
        tenantId: opp.tenantId, actorUserId: actor.userId, action: "opportunity.move_back",
        entityType: "opportunity", entityId: opp.id, after: { from: stage, to: back },
      });
      return { ok: true, stage: back, moved: true, skipped: [] };
    }

    case "executed":
      return move(`Executed on ${formatDate(on)}`);

    case "move":
      return move(`Done on ${formatDate(on)}`);
  }
}

type Quote = { insurer: string; plan: string | null; premium: number | null; sumAssured: number | null };

/** The quotes "Quotation prepared" recorded. */
function quotesOf(opp: ClientOpportunity): Quote[] {
  const d = (opp.stepDetails as Record<string, Record<string, unknown>> | null)?.gi_quotation?.quotes;
  return Array.isArray(d) ? (d as Quote[]) : [];
}

/** The quote the client chose (general) or the quotation (life). */
function chosenQuote(opp: ClientOpportunity): Quote | null {
  const sd = (opp.stepDetails ?? {}) as Record<string, Record<string, unknown>>;
  const c = (sd.gi_review?.chosen ?? sd.li_quotation?.chosen) as Quote | undefined;
  return c && typeof c === "object" ? c : null;
}

/**
 * The Meetings module marked a meeting completed: an open opportunity whose
 * meeting it is, still at "Discussion / meeting", moves on — the same as its
 * "Meeting done" button. A no-op for any other meeting.
 */
export async function onOpportunityMeetingCompleted(tx: Tx, actor: Actor, meetingId: string): Promise<void> {
  const rows = (await tx.execute(sql`
    SELECT id FROM client_opportunities
     WHERE tenant_id = ${actor.tenantId}::uuid AND meeting_id = ${meetingId}::uuid AND status = 'open'
  `)).rows as Array<{ id: string }>;
  // The Meetings routes open a plain transaction: credit the Timeline's lines to who completed it.
  if (rows.length) await actAs(tx, actor.userId);
  for (const r of rows) {
    const inst = await ensureInstanceFor(tx, actor.tenantId, "opportunity", r.id);
    if (inst.currentStageKey !== "discussion") continue;
    await advanceOpportunity(tx, actor, r.id, { remarks: `Meeting completed in Meetings, ${formatDate(istToday())}` });
  }
}

/** Noon-ish in India on a picked day; now when the day is today. */
function heldAt(day: string): Date {
  return day === istToday() ? new Date() : new Date(`${day}T11:00:00+05:30`);
}

/** A conversation with the client on `day`: their last contact, forward only. */
async function stampClientContact(tx: Tx, tenantId: string, investorId: string | null, day: string): Promise<void> {
  if (!investorId) return;
  const at = heldAt(day).toISOString();
  await tx.execute(sql`
    UPDATE investors SET last_contact_at = GREATEST(COALESCE(last_contact_at, ${at}::timestamptz), ${at}::timestamptz)
     WHERE id = ${investorId}::uuid AND tenant_id = ${tenantId}::uuid`);
  try {
    await tx.transaction(async (sp: Tx) => { await getClientHealth(sp, tenantId, investorId); });
  } catch {
    /* best-effort: the daily refresh catches it */
  }
}

/**
 * "Meeting done" on the opportunity completes the linked meeting the way the
 * Meetings page does (applyMeetingCompleted): the client's last / next review,
 * their contact date, the family's review, the next review booking. It was a
 * bare status flip, so the client stayed "review due" after the meeting.
 */
async function completeOpportunityMeeting(tx: Tx, actor: Actor, meetingId: string, day: string): Promise<void> {
  const [row] = await tx
    .select()
    .from(reviewMeetings)
    .where(and(eq(reviewMeetings.id, meetingId), eq(reviewMeetings.tenantId, actor.tenantId)))
    .limit(1);
  if (!row || !["scheduled", "confirmed", "in_progress", "rescheduled"].includes(row.status)) return;
  // Held on the meeting's own day keeps its time; another day is that day.
  const bookedDay = new Date(new Date(row.meetingDate).getTime() + 5.5 * 36e5).toISOString().slice(0, 10);
  const held = bookedDay === day ? new Date(row.meetingDate) : heldAt(day);
  await tx
    .update(reviewMeetings)
    .set({ status: "completed" as const, meetingDate: held, actualEndAt: new Date(), updatedAt: new Date() })
    .where(and(eq(reviewMeetings.id, meetingId), eq(reviewMeetings.tenantId, actor.tenantId)));
  // Imported here, not at the top: complete.ts imports this module.
  const { applyMeetingCompleted } = await import("@/lib/review-meetings/complete");
  await applyMeetingCompleted(tx, { tenantId: actor.tenantId, actorId: actor.userId, before: row, reviewedAt: held });
}
