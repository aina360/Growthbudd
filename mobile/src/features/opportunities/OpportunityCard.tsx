/**
 * One opportunity and its journey — the app's port of the CRM's opportunity
 * card (components/opportunities/OpportunitiesPanel + StepActions +
 * LaterControls). The current step offers what that step asks for (log a
 * call, schedule the meeting, meeting done, order placed, policy issued …);
 * each pop-up asks only for what the step needs and the next follow-up — no
 * notes box (the firm's rule for journey pop-ups). The server applies the
 * compliance gates and the automatic skips; a blocked move comes back with
 * the checklist, which the card shows.
 *
 * The steps are the server's (o.stages / current / next / previous), so an MF,
 * general or insurance journey draws whatever it returns. What each step asks
 * for is steps.ts — the insurance journeys (general & health, life — LIC /
 * private) included: the upload link, the quotes, the client's pick, the
 * payment, the policy (recorded on the client), the checks, the policy PDF,
 * the insurer's decision, and Move back.
 */

import React, { useEffect, useState } from "react";
import { View, Pressable, ScrollView, StyleSheet, Alert, Linking, Share } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { Text } from "../../components/ui/Text";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { StatusPill } from "../../components/ui/StatusPill";
import { TextField } from "../../components/ui/TextField";
import { SelectField } from "../../components/ui/SelectField";
import { Segmented } from "../../components/ui/Segmented";
import { BottomSheet } from "../../components/ui/BottomSheet";
import { DateField } from "../../components/form/DateField";
import { Chip } from "../../components/ui/Chip";
import { api, ApiError } from "../../api/client";
import { toast } from "../../lib/toast";
import { inr, fmtDate } from "../../lib/format";
import { palette, radius, spacing, fontWeight } from "../../theme/tokens";
import {
  useOpportunityWrite, istDay, istDayOf, OPPORTUNITY_LOST_REASONS,
  type OpportunityView, type Staff,
} from "./api";
import {
  specsFor, OPS_TITLE, quoteOf, recorded, recordedQuotes, chosenQuote, numOrNull, cleanQuotes, yearOn, stepToast,
  type Spec, type FieldKey, type Quote,
} from "./steps";
import {
  INSURANCE_DOCS, LIFE_POLICY_TYPES, GENERAL_POLICY_TYPES, VERIFY_CHECKS, POST_ISSUE_CHECKS, MEDICAL_TESTS,
  PAY_MODES, ROUTES, FREQUENCIES, DOC_CHANNELS, options, type Pair,
} from "./insurance-data";
import type { SendFormResult } from "../client-forms/api";

const MODES = [{ value: "office", label: "At the office" }, { value: "client_place", label: "At the client's place" }, { value: "online", label: "Video call" }, { value: "phone", label: "Phone call" }];
const TIME_SLOTS = (() => {
  const out: { value: string; label: string }[] = [];
  for (let h = 7; h < 22; h++) for (const m of [0, 30]) {
    const hh = String(h).padStart(2, "0"), mm = String(m).padStart(2, "0");
    out.push({ value: `${hh}:${mm}`, label: `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? "AM" : "PM"}` });
  }
  return out;
})();
const errMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export function OpportunityCard({ o, canWork, staff, showClient, clientName }: {
  o: OpportunityView;
  canWork: boolean;
  /** Who a step can be handed to / an RTA check given to. */
  staff: Staff[];
  /** On the module's detail screen: a link to the client. */
  showClient?: boolean;
  clientName?: string;
}) {
  const router = useRouter();
  const w = useOpportunityWrite(o.id);
  const [spec, setSpec] = useState<Spec | null>(null);
  const [sheet, setSheet] = useState<null | "later" | "lost" | "followup" | "approve" | "reject" | "needs">(null);
  const open = o.status === "open";
  const gateOpen = o.gate.some((g) => !g.satisfied);
  const rtaTaskId = o.gate.find((g) => g.completeTaskId && !g.satisfied)?.completeTaskId;
  const today = istDay();
  const due = istDayOf(o.followUpAt);
  // Insurance: a quote needs a recorded needs analysis (the proposal step's gate).
  const needsAnalysisDue = o.pipeline === "insurance" && (o.current.key === "suitability" || o.next?.key === "proposal") && !hasNeeds(o.needsAnalysis);
  const statusPill = o.status === "won" ? <StatusPill label="Won" tone="success" size="sm" />
    : o.status === "lost" ? <StatusPill label="Lost" tone="danger" size="sm" />
    : o.later ? <StatusPill label="Later" tone="neutral" size="sm" />
    : <StatusPill label={o.current.name} tone={o.current.delayed ? "danger" : "info"} size="sm" />;

  const resume = async () => {
    try { await w.later.mutateAsync({ action: "resume" }); toast.success("Back to work"); } catch { /* global toast */ }
  };
  // Insurance journeys: one step back, logged in the history.
  const moveBack = (s: Spec) => Alert.alert(s.title ?? s.label, "The journey returns to that step. This is logged in the history.", [
    { text: "Cancel", style: "cancel" },
    { text: "Move back", onPress: async () => {
      try { await w.step.mutateAsync({ action: "move_back" }); toast.success(`Back to "${o.previous?.name ?? "the previous step"}"`); } catch { /* global toast */ }
    } },
  ]);
  const completeRta = async () => {
    if (!rtaTaskId) return;
    try { await w.completeTask.mutateAsync(rtaTaskId); toast.success("RTA data check done"); } catch { /* global toast */ }
  };

  return (
    <Card style={{ marginBottom: spacing.md }}>
      <View style={styles.head}>
        <View style={{ flex: 1 }}>
          <Text variant="body" style={{ fontWeight: fontWeight.semibold }} numberOfLines={2}>{o.productLabel}</Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {[o.expectedValue ? `${inr(o.expectedValue)}${o.investmentMode ? ` ${o.investmentMode === "sip" ? "SIP" : "lumpsum"}` : ""}` : null, o.ownerName ? `Owner ${o.ownerName}` : null].filter(Boolean).join(" · ") || "—"}
          </Text>
          {showClient ? (
            o.investorId ? (
              <Pressable onPress={() => router.push(`/m/investors/${o.investorId}` as any)} accessibilityRole="link" style={styles.clientLink}>
                <Text variant="caption" tone="brand" numberOfLines={1}>{clientName ?? "Open client"} →</Text>
              </Pressable>
            ) : null
          ) : null}
        </View>
        {statusPill}
      </View>

      {/* The journey */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stages}>
        {o.stages.map((s, i) => (
          <View key={`${s.key}-${i}`} style={[styles.stage, s.status === "current" && styles.stageCur]}>
            <Feather name={s.status === "done" || s.status === "auto" ? "check-circle" : s.status === "skipped" ? "skip-forward" : s.status === "current" ? "circle" : "circle"}
              size={11} color={s.status === "current" ? palette.brand : s.status === "upcoming" ? palette.faint : palette.success} />
            <Text variant="caption" style={{ color: s.status === "current" ? palette.brand : s.status === "upcoming" ? palette.faint : palette.ink, fontWeight: s.status === "current" ? fontWeight.semibold : fontWeight.regular }}>{s.name}</Text>
          </View>
        ))}
      </ScrollView>

      {open && o.later ? (
        <View style={styles.laterBox}>
          <Text variant="caption" style={{ fontWeight: fontWeight.semibold }}>Client wants it later{o.later.revisitOn ? ` — revisit ${fmtDate(o.later.revisitOn)}` : ""}</Text>
          {o.later.reason ? <Text variant="caption" tone="muted">“{o.later.reason}”</Text> : null}
          {o.later.money ? <Text variant="caption" tone="muted">Waiting for {o.later.money.label}{o.later.money.amount ? ` · ${inr(o.later.money.amount)}` : ""}{o.later.money.expectedOn ? ` on ${fmtDate(o.later.money.expectedOn)}` : ""}</Text> : null}
          {canWork ? (
            <View style={styles.row}>
              <Button label="Resume now" size="sm" loading={w.later.isPending} onPress={resume} />
              <Button label="New date" size="sm" variant="secondary" onPress={() => setSheet("later")} />
              <Button label="Close as lost" size="sm" variant="ghost" onPress={() => setSheet("lost")} />
            </View>
          ) : null}
        </View>
      ) : open ? (
        <Pressable style={styles.fu} disabled={!canWork} onPress={() => setSheet("followup")} accessibilityRole="button">
          <Feather name="calendar" size={13} color={!due || due <= today ? (due && due < today ? palette.danger : palette.warning) : palette.muted} />
          <Text variant="caption" style={{ flex: 1, color: due && due < today ? palette.danger : palette.ink }}>
            {due ? `Next follow-up ${fmtDate(due)}` : "No follow-up set"}
          </Text>
          {canWork ? <Text variant="caption" tone="brand">Change</Text> : null}
        </Pressable>
      ) : o.status === "lost" && o.lostReason ? (
        <Text variant="caption" tone="muted" style={{ marginTop: spacing.sm }}>Lost: {o.lostReason}{o.closedAt ? ` · ${fmtDate(o.closedAt)}` : ""}</Text>
      ) : o.closedAt ? (
        <Text variant="caption" tone="muted" style={{ marginTop: spacing.sm }}>Won {fmtDate(o.closedAt)}</Text>
      ) : null}

      {/* What stands in the way of the next step */}
      {open && !o.later && gateOpen ? (
        <View style={styles.gate}>
          <Text variant="caption" style={{ fontWeight: fontWeight.semibold, marginBottom: 2 }}>Before {o.next?.name ?? "moving on"}</Text>
          {o.gate.filter((g) => !g.satisfied).map((g, i) => (
            <View key={i} style={styles.gateRow}>
              <Feather name="alert-circle" size={13} color={palette.warning} />
              <View style={{ flex: 1 }}>
                <Text variant="caption">{g.label}</Text>
                {g.hint ? <Text variant="caption" tone="muted">{g.hint}</Text> : null}
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {open && (o.stepTasks?.length ?? 0) > 0 ? (
        <View style={{ marginTop: spacing.sm }}>
          {(o.stepTasks ?? []).map((t, i) => (
            <Text key={i} variant="caption" tone="muted">• {t.title}{t.assigneeName ? ` — ${t.assigneeName}` : ""}{t.dueAt ? `, due ${fmtDate(t.dueAt)}` : ""}</Text>
          ))}
        </View>
      ) : null}

      {canWork && open && !o.later ? (
        <View style={styles.actions}>
          {o.current.key === "txn_review" ? (
            <>
              <Button label="Approve transaction" size="sm" onPress={() => setSheet("approve")} />
              <Button label="Reject transaction" size="sm" variant="secondary" onPress={() => setSheet("reject")} />
            </>
          ) : null}
          {rtaTaskId ? <Button label="Complete RTA data check" size="sm" loading={w.completeTask.isPending} onPress={completeRta} /> : null}
          {o.next && o.current.key !== "txn_review" ? specsFor(o).map((s) => (
            <Button key={s.action} label={s.label} size="sm" variant={s.primary ? "primary" : "secondary"} disabled={s.moves && gateOpen}
              loading={s.action === "move_back" && w.step.isPending} onPress={() => (s.action === "move_back" ? moveBack(s) : setSpec(s))} />
          )) : null}
          {o.pipeline === "insurance" && (needsAnalysisDue || o.needsAnalysis) ? (
            <Button label={o.needsAnalysis ? "Edit needs analysis" : "Record needs analysis"} size="sm" variant={needsAnalysisDue ? "primary" : "secondary"} onPress={() => setSheet("needs")} />
          ) : null}
          {(o.current.key === "proposal" || o.next?.key === "proposal") && o.pipeline !== "general" ? (
            <Button label="Create proposal" size="sm" variant="ghost" onPress={() => router.push(`/m/proposals/new?investorId=${o.investorId}&opportunityId=${o.id}` as any)} />
          ) : null}
          <Button label="Client wants it later" size="sm" variant="ghost" onPress={() => setSheet("later")} />
          <Button label="Mark lost" size="sm" variant="ghost" onPress={() => setSheet("lost")} />
        </View>
      ) : null}

      {spec ? <StepSheet o={o} spec={spec} staff={staff} onClose={() => setSpec(null)} /> : null}
      <FollowUpSheet o={o} visible={sheet === "followup"} onClose={() => setSheet(null)} />
      <LaterSheet o={o} visible={sheet === "later"} onClose={() => setSheet(null)} />
      <LostSheet o={o} visible={sheet === "lost"} onClose={() => setSheet(null)} />
      <ApproveSheet o={o} staff={staff} visible={sheet === "approve"} onClose={() => setSheet(null)} />
      <RejectSheet o={o} visible={sheet === "reject"} onClose={() => setSheet(null)} />
      {sheet === "needs" ? <NeedsSheet o={o} onClose={() => setSheet(null)} /> : null}
    </Card>
  );
}

/* ─────────────────────────────── the step pop-up ─────────────────────────────── */

function StepSheet({ o, spec, staff, onClose }: { o: OpportunityView; spec: Spec; staff: Staff[]; onClose: () => void }) {
  const w = useOpportunityWrite(o.id);
  const today = istDay();
  const has = (k: FieldKey) => spec.fields.includes(k);
  const life = o.journey === "ins_life";
  const chosen = chosenQuote(o);
  const startAt = (() => { const d = o.meeting?.at ? new Date(o.meeting.at) : null; return d && Number.isFinite(d.getTime()) ? d : null; })();
  const pad = (n: number) => String(n).padStart(2, "0");
  const [on, setOn] = useState(today);
  const [outcome, setOutcome] = useState<"spoke" | "no_answer">("spoke");
  const [mDay, setMDay] = useState(startAt ? `${startAt.getFullYear()}-${pad(startAt.getMonth() + 1)}-${pad(startAt.getDate())}` : istDay(1));
  const [mTime, setMTime] = useState(startAt ? `${pad(startAt.getHours())}:${pad(startAt.getMinutes() - (startAt.getMinutes() % 30))}` : "11:00");
  const [mode, setMode] = useState(o.meeting?.mode ?? "office");
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [dueOn, setDueOn] = useState(istDay(2));
  // A payment defaults to the premium of the quote the client chose.
  const [amount, setAmount] = useState(() => (has("payment") && chosen?.premium != null ? String(chosen.premium) : o.expectedValue ? String(o.expectedValue) : ""));
  const [orderNo, setOrderNo] = useState("");
  const [formNo, setFormNo] = useState("");
  const [policyNo, setPolicyNo] = useState("");
  const fuDay = istDayOf(o.followUpAt);
  const defaultFollowUp = fuDay && fuDay > today ? fuDay : istDay(2);
  // A meeting's day is the follow-up unless another is picked (steps.ts).
  const [followUpOn, setFollowUpOn] = useState(has("meeting") ? "" : defaultFollowUp);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  // ── insurance journeys ──
  const [channel, setChannel] = useState("both");
  const [quotes, setQuotes] = useState<Quote[]>(() => { const had = recordedQuotes(o); return had.length ? had : [quoteOf({})]; });
  const [quoteIndex, setQuoteIndex] = useState<string | null>(null);
  const [lifeQuote, setLifeQuote] = useState<Quote>(() => quoteOf(recorded(o, "li_quotation").chosen));
  const [insurer, setInsurer] = useState(String(chosen?.insurer ?? ""));
  const [plan, setPlan] = useState(String(chosen?.plan ?? ""));
  const [policyType, setPolicyType] = useState<string | null>(null);
  const [premium, setPremium] = useState(chosen?.premium != null ? String(chosen.premium) : "");
  const [sumAssured, setSumAssured] = useState(chosen?.sumAssured != null ? String(chosen.sumAssured) : "");
  const [frequency, setFrequency] = useState("annual");
  const [renewalOn, setRenewalOn] = useState("");
  const [maturityOn, setMaturityOn] = useState("");
  const [termYears, setTermYears] = useState("");
  const [payTermYears, setPayTermYears] = useState("");
  const [payMode, setPayMode] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [route, setRoute] = useState<string | null>(null);
  const [tests, setTests] = useState<string[]>([]);
  const [checks, setChecks] = useState<string[]>([]);
  const [refund, setRefund] = useState("");
  const [reason, setReason] = useState<string | null>(spec.reasons?.[0] ?? null);
  const [revisitOn, setRevisitOn] = useState(istDay(30));
  const [file, setFile] = useState<{ uri: string; name: string; mime: string; size: number | null } | null>(null);
  const noAnswer = has("outcome") && outcome === "no_answer";
  const digits = (v: string) => v.replace(/[^0-9.]/g, "");
  const toggle = (list: string[], set: (v: string[]) => void, k: string) => set(list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);

  const step = async (extra: Record<string, unknown>) => {
    try {
      const r = await w.step.mutateAsync({ action: spec.action, followUpOn: spec.followUp && followUpOn ? followUpOn : null, ...extra });
      toast.success(stepToast(r, spec.action));
      onClose();
    } catch { /* the global toast says why; a blocked move refreshes the card's checklist */ }
  };

  /** Mint the document link and send it (or hand it to the RM); the step then records how it went out. */
  const sendDocsLink = async (): Promise<boolean> => {
    let url: string | undefined;
    try {
      const t = await api.post<{ url?: string }>("/api/share-tokens", {
        kind: "document_collection", subjectType: "investor", subjectId: o.investorId, expiresInDays: 7,
        payload: { requiredDocs: INSURANCE_DOCS[o.journey ?? "ins_general"] ?? INSURANCE_DOCS.ins_general, clientType: "individual" },
      });
      url = t.url;
    } catch (e) {
      toast.error(errMsg(e, "Could not create the link"));
      return false;
    }
    if (!url) { toast.error("Could not create the link"); return false; }
    if (channel === "self") {
      Share.share({ message: url }).catch(() => {});
      return true;
    }
    try {
      const r = await api.post<SendFormResult>("/api/client-forms/send", { subjectType: "investor", subjectId: o.investorId, kind: "document_collection", channel, url });
      // A proactive WhatsApp the pipeline had to skip goes from the RM's own WhatsApp instead.
      const fallback = channel !== "email" && !r.whatsapped && r.waMeUrl ? r.waMeUrl : null;
      if (fallback) Linking.openURL(fallback).catch(() => {});
      if (r.ok === false && !fallback) { toast.error(r.summary || "Could not send the link"); return false; }
      return true;
    } catch (e) {
      toast.error(errMsg(e, "Could not send the link"));
      return false;
    }
  };

  const pickPolicy = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ["application/pdf", "image/*"], copyToCacheDirectory: true });
    if (!r.canceled && r.assets?.[0]) {
      const a = r.assets[0];
      setFile({ uri: a.uri, name: a.name, mime: a.mimeType ?? "application/pdf", size: a.size ?? null });
    }
  };

  /** Upload the policy PDF to the client's documents; its id, or null (said why). */
  const uploadPolicy = async (): Promise<string | null> => {
    if (!file) { toast.error("Choose the policy PDF."); return null; }
    if (file.size != null && file.size > 15 * 1024 * 1024) { toast.error("The file is over 15 MB."); return null; }
    try {
      const form = new FormData();
      form.append("file", { uri: file.uri, name: file.name, type: file.mime } as any);
      form.append("kind", "general");
      form.append("docType", "insurance_policy");
      const up = await api.upload<{ key: string; contentType?: string; sizeBytes?: number }>("/api/compliance/upload", form);
      const doc = await api.post<{ id: string }>(`/api/investors/${o.investorId}/documents`, {
        name: file.name, storageKey: up.key, mimeType: up.contentType ?? file.mime, sizeBytes: up.sizeBytes ?? file.size ?? undefined,
        category: "other", tags: ["insurance_policy"],
      });
      return doc.id ?? null;
    } catch (e) {
      toast.error(errMsg(e, "Could not upload the policy"));
      return null;
    }
  };

  const save = async (force = false) => {
    if (noAnswer && !followUpOn) return toast.error("Pick when to try again.");
    if (has("assignee") && !assigneeId) return toast.error("Pick who does it.");
    if (has("amount") && !(Number(amount) > 0)) return toast.error("Enter the amount.");
    if (has("policyNo") && !policyNo.trim()) return toast.error("Enter the policy number.");
    if (has("policy")) {
      if (!policyNo.trim()) return toast.error("Enter the policy number.");
      if (!insurer.trim()) return toast.error("Enter the insurer.");
      if (!policyType) return toast.error("Pick the policy type.");
    }
    if (has("payment") && (!(Number(amount) > 0) || !payMode)) return toast.error("Enter the amount and how the client paid.");
    if (has("quoteChoice") && quoteIndex == null) return toast.error("Pick the quote the client chose.");
    setBusy(true);
    try {
      if (has("meeting")) {
        const when = new Date(`${mDay}T${mTime}:00`);
        if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() - 5 * 6e4) return toast.error("Pick a date and time from now on.");
        let meetingId = o.meeting?.id ?? null;
        try {
          if (spec.action === "reschedule_meeting" && meetingId) {
            await api.patch(`/api/review-meetings/${meetingId}`, { meetingDate: when.toISOString(), meetingMode: mode });
          } else {
            // Through the Meetings API: the same double-booking check, reminder and attendees.
            const r = await api.post<{ id: string }>("/api/review-meetings", {
              investorId: o.investorId, category: "new", meetingType: "new_investment_discussion",
              subject: `${o.productLabel} — discussion`, meetingDate: when.toISOString(), durationMinutes: 30, meetingMode: mode, force,
            });
            meetingId = r.id;
          }
        } catch (e) {
          if (e instanceof ApiError && e.status === 409 && e.body?.error === "rm_conflict") { setConflict(true); return; }
          return toast.error(errMsg(e, "Could not schedule the meeting"));
        }
        await step({ meetingId });
        return;
      }
      if (has("docsLink") && !(await sendDocsLink())) return;
      let documentId: string | null = null;
      if (has("policyFile")) {
        documentId = await uploadPolicy();
        if (!documentId) return;
      }
      await step({
        on: has("on") ? on : null,
        outcome: has("outcome") ? outcome : null,
        assigneeId: has("assignee") ? assigneeId : null,
        dueOn: has("assignee") ? dueOn : null,
        amount: has("amount") || has("payment") ? Number(amount) : null,
        orderNo: has("orderNo") ? orderNo.trim() : null,
        formNo: has("formNo") ? formNo.trim() : null,
        policyNo: has("policyNo") || has("policy") ? policyNo.trim() : null,
        channel: has("docsLink") ? channel : null,
        quotes: has("quotes") ? cleanQuotes(quotes) : null,
        quoteIndex: has("quoteChoice") ? Number(quoteIndex) : null,
        ...(has("lifeQuote")
          ? { insurer: lifeQuote.insurer.trim(), plan: lifeQuote.plan.trim() || null, premium: numOrNull(lifeQuote.premium), sumAssured: numOrNull(lifeQuote.sumAssured) }
          : {}),
        ...(has("policy")
          ? {
              insurer: insurer.trim(), plan: plan.trim() || null, policyType, premium: numOrNull(premium), sumAssured: numOrNull(sumAssured),
              frequency: life ? frequency : "annual", startOn: on,
              renewalOn: renewalOn || (life ? null : yearOn(on)),
              maturityOn: life ? maturityOn || null : null,
              termYears: life ? numOrNull(termYears) : null, payTermYears: life ? numOrNull(payTermYears) : null,
            }
          : {}),
        payMode: has("payment") ? payMode : null,
        reference: has("payment") ? reference.trim() || null : null,
        route: has("route") ? route : null,
        tests: has("tests") ? tests : null,
        checks: has("verify") || has("postIssue") ? checks : null,
        refundAmount: has("refund") ? numOrNull(refund) : null,
        reason: has("reason") ? reason : null,
        revisitOn: has("revisit") ? revisitOn : null,
        documentId,
      });
    } finally {
      setBusy(false);
    }
  };

  const title = spec.action === "assign_ops" ? OPS_TITLE[o.current.key] ?? "Assign to operations" : spec.title ?? spec.label;
  const quotesOnFile = recordedQuotes(o);
  const sumLabel = life ? "Sum assured (₹)" : "Sum insured (₹)";
  return (
    <BottomSheet visible onClose={onClose} title={`${title} — ${o.productLabel}`} scroll>
      {has("meeting") ? (
        <>
          <DateField label="Meeting date" value={mDay} onChange={setMDay} />
          <SelectField label="Time" value={mTime} options={TIME_SLOTS} onChange={setMTime} />
          <SelectField label="Where" value={mode} options={MODES} onChange={setMode} />
          {conflict ? (
            <View style={styles.conflict}>
              <Text variant="caption" style={{ color: palette.danger }}>The RM already has a meeting then.</Text>
              <Button label="Schedule anyway" size="sm" variant="secondary" loading={busy} onPress={() => { setConflict(false); save(true); }} />
            </View>
          ) : null}
        </>
      ) : null}
      {has("outcome") ? (
        <View style={{ marginBottom: spacing.md }}>
          <Segmented<"spoke" | "no_answer"> options={[{ key: "spoke", label: "Spoke to the client" }, { key: "no_answer", label: "No answer" }]} value={outcome} onChange={setOutcome} />
        </View>
      ) : null}

      {/* ── insurance journeys ── */}
      {has("docsLink") ? (
        <>
          <SelectField label="Send it by" required value={channel} options={options(DOC_CHANNELS)} onChange={setChannel} />
          <Text variant="caption" tone="muted" style={styles.note}>
            Upload link for: {(INSURANCE_DOCS[o.journey ?? "ins_general"] ?? INSURANCE_DOCS.ins_general).map((d) => d.label).join(", ")}. The step moves on by itself when they upload.
          </Text>
        </>
      ) : null}
      {has("quotes") ? (
        <>
          {quotes.map((q, i) => (
            <View key={i} style={i > 0 ? styles.quoteSep : undefined}>
              <QuoteFields q={q} index={i} sumLabel={sumLabel} onChange={(v) => setQuotes(quotes.map((x, j) => (j === i ? v : x)))} />
            </View>
          ))}
          {quotes.length < 3 ? <Button label="Another insurer's quote" size="sm" variant="ghost" onPress={() => setQuotes([...quotes, quoteOf({})])} style={{ alignSelf: "flex-start", marginBottom: spacing.sm }} /> : null}
        </>
      ) : null}
      {has("quoteChoice") ? (quotesOnFile.length ? (
        <SelectField label="The client chose" required value={quoteIndex} placeholder="Pick the quote"
          options={quotesOnFile.map((q, i) => ({ value: String(i), label: `${q.insurer}${q.plan ? ` — ${q.plan}` : ""}${Number(q.premium) > 0 ? `, ${inr(q.premium)}` : ""}` }))}
          onChange={setQuoteIndex} />
      ) : (
        <Text variant="caption" tone="muted" style={styles.note}>No quotes were recorded — move back to "Quotation prepared" and enter them.</Text>
      )) : null}
      {has("lifeQuote") ? <QuoteFields q={lifeQuote} sumLabel={sumLabel} onChange={setLifeQuote} /> : null}
      {has("payment") ? (
        <>
          <TextField label="Amount collected (₹)" required value={amount} onChangeText={(v) => setAmount(digits(v))} keyboardType="decimal-pad" />
          <SelectField label="Paid by" required value={payMode} options={options(PAY_MODES)} onChange={setPayMode} />
          <TextField label="Reference / cheque no." value={reference} onChangeText={setReference} autoCapitalize="characters" />
        </>
      ) : null}
      {has("policy") ? (
        <>
          <TextField label="Policy number" required value={policyNo} onChangeText={setPolicyNo} autoCapitalize="characters" />
          <TextField label="Insurer" required value={insurer} onChangeText={setInsurer} />
          <TextField label="Plan" value={plan} onChangeText={setPlan} />
          <SelectField label="Policy type" required value={policyType} options={options(life ? LIFE_POLICY_TYPES : GENERAL_POLICY_TYPES)} onChange={setPolicyType} />
          <View style={styles.pair}>
            <View style={{ flex: 1 }}><TextField label="Premium (₹)" value={premium} onChangeText={(v) => setPremium(digits(v))} keyboardType="decimal-pad" /></View>
            <View style={{ flex: 1 }}><TextField label={sumLabel} value={sumAssured} onChangeText={(v) => setSumAssured(digits(v))} keyboardType="decimal-pad" /></View>
          </View>
          {life ? (
            <>
              <SelectField label="Premium paid" value={frequency} options={options(FREQUENCIES)} onChange={setFrequency} />
              <View style={styles.pair}>
                <View style={{ flex: 1 }}><TextField label="Policy term (years)" value={termYears} onChangeText={(v) => setTermYears(digits(v))} keyboardType="number-pad" /></View>
                <View style={{ flex: 1 }}><TextField label="Paying term (years)" value={payTermYears} onChangeText={(v) => setPayTermYears(digits(v))} keyboardType="number-pad" /></View>
              </View>
              <DateField label="Next premium due" value={renewalOn} onChange={setRenewalOn} />
              <DateField label="Maturity date" value={maturityOn} onChange={setMaturityOn} />
            </>
          ) : (
            <DateField label="Renewal date" value={renewalOn} onChange={setRenewalOn} help={`Default: ${fmtDate(yearOn(on))}, a year from the issue date.`} />
          )}
          <Text variant="caption" tone="muted" style={styles.note}>The policy is recorded on the client's insurance register.</Text>
        </>
      ) : null}
      {has("route") ? <SelectField label="Submitted through" required value={route} options={options(ROUTES)} onChange={setRoute} /> : null}
      {has("tests") ? (
        <View style={{ marginBottom: spacing.md }}>
          <Text variant="label" style={{ marginBottom: spacing.xs }}>Tests done</Text>
          <View style={styles.chips}>{MEDICAL_TESTS.map((t) => <Chip key={t} label={t} selected={tests.includes(t)} onPress={() => toggle(tests, setTests, t)} />)}</View>
        </View>
      ) : null}
      {has("verify") ? <Ticks label="Checked against the quote and the proposal" options={VERIFY_CHECKS} value={checks} onToggle={(k) => toggle(checks, setChecks, k)} /> : null}
      {has("postIssue") ? <Ticks label="Done" options={POST_ISSUE_CHECKS} value={checks} onToggle={(k) => toggle(checks, setChecks, k)} /> : null}
      {has("reason") && spec.reasons ? <SelectField label="Why" required value={reason} options={spec.reasons.map((r) => ({ value: r, label: r }))} onChange={setReason} /> : null}
      {has("revisit") ? <DateField label="Take it up again on" required value={revisitOn} onChange={setRevisitOn} min={istDay(1)} /> : null}
      {has("refund") ? (
        <TextField label={spec.action === "policy_verified" ? "Excess premium to refund (₹)" : "Premium to refund (₹)"} value={refund} onChangeText={(v) => setRefund(digits(v))} keyboardType="decimal-pad" />
      ) : null}
      {has("policyFile") ? (
        <View style={{ marginBottom: spacing.md }}>
          <Text variant="label" style={{ marginBottom: spacing.xs }}>Policy PDF</Text>
          <Button label={file ? file.name : "Choose the policy PDF"} size="sm" variant="secondary" icon={<Feather name="paperclip" size={14} color={palette.ink} />} onPress={pickPolicy} style={{ alignSelf: "flex-start" }} />
          <Text variant="caption" tone="muted" style={{ marginTop: spacing.xs }}>Saved to the client's documents.</Text>
        </View>
      ) : null}

      {has("amount") ? <TextField label="Amount (₹)" required value={amount} onChangeText={(v) => setAmount(digits(v))} keyboardType="decimal-pad" /> : null}
      {has("formNo") ? <TextField label={has("route") ? "Proposal / application number" : "Proposal form number"} value={formNo} onChangeText={setFormNo} autoCapitalize="characters" /> : null}
      {has("policyNo") ? <TextField label="Policy number" required value={policyNo} onChangeText={setPolicyNo} autoCapitalize="characters" /> : null}
      {has("orderNo") ? <TextField label="Order number" value={orderNo} onChangeText={setOrderNo} autoCapitalize="characters" /> : null}
      {has("on") ? <DateField label={spec.onLabel ?? "Done on"} value={on} onChange={setOn} max={today} /> : null}
      {has("assignee") ? (
        <>
          <SelectField label="Who does it" value={assigneeId} placeholder="Pick a person" options={staff.map((s) => ({ value: s.id, label: s.name }))} onChange={setAssigneeId} />
          <DateField label="Due on" value={dueOn} onChange={setDueOn} />
        </>
      ) : null}
      {spec.followUp ? (
        <DateField label={noAnswer ? "Try again on" : has("meeting") ? "Next follow-up (optional — the meeting day)" : "Next follow-up"} value={followUpOn} onChange={setFollowUpOn} />
      ) : null}
      <Button label="Save" full loading={busy || w.step.isPending} onPress={() => save(false)} style={{ marginTop: spacing.sm }} />
    </BottomSheet>
  );
}

/** One insurer's quote: insurer, plan, premium, cover. The first is required. */
function QuoteFields({ q, index, sumLabel, onChange }: { q: Quote; index?: number; sumLabel: string; onChange: (q: Quote) => void }) {
  const first = index == null || index === 0;
  const digits = (v: string) => v.replace(/[^0-9.]/g, "");
  return (
    <>
      <View style={styles.pair}>
        <View style={{ flex: 1 }}><TextField label={index != null ? `Insurer ${index + 1}` : "Insurer"} required={first} value={q.insurer} onChangeText={(v) => onChange({ ...q, insurer: v })} /></View>
        <View style={{ flex: 1 }}><TextField label="Plan" value={q.plan} onChangeText={(v) => onChange({ ...q, plan: v })} /></View>
      </View>
      <View style={styles.pair}>
        <View style={{ flex: 1 }}><TextField label="Premium (₹)" required={first || !!q.insurer.trim()} value={q.premium} onChangeText={(v) => onChange({ ...q, premium: digits(v) })} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><TextField label={sumLabel} value={q.sumAssured} onChangeText={(v) => onChange({ ...q, sumAssured: digits(v) })} keyboardType="decimal-pad" /></View>
      </View>
    </>
  );
}

/** A list of checks, each ticked on its own. */
function Ticks({ label, options: opts, value, onToggle }: { label: string; options: Pair[]; value: string[]; onToggle: (k: string) => void }) {
  return (
    <View style={{ marginBottom: spacing.md }}>
      <Text variant="label" style={{ marginBottom: spacing.xs }}>{label}</Text>
      {opts.map(([k, l]) => {
        const on = value.includes(k);
        return (
          <Pressable key={k} style={styles.option} onPress={() => onToggle(k)} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
            <Feather name={on ? "check-square" : "square"} size={16} color={on ? palette.brand : palette.faint} />
            <Text style={{ flex: 1 }}>{l}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/* ─────────────────────────────── the other pop-ups ─────────────────────────────── */

function FollowUpSheet({ o, visible, onClose }: { o: OpportunityView; visible: boolean; onClose: () => void }) {
  const w = useOpportunityWrite(o.id);
  const [day, setDay] = useState(istDayOf(o.followUpAt) ?? istDay(2));
  // Each opening starts from the follow-up as it stands now (it moves with every step).
  useEffect(() => { if (visible) setDay(istDayOf(o.followUpAt) ?? istDay(2)); }, [visible]);
  const save = async () => {
    if (w.patch.isPending) return;
    if (!day || day < istDay()) return toast.error("Pick today or a later day.");
    try { await w.patch.mutateAsync({ followUpOn: day }); toast.success(`Follow-up set for ${fmtDate(day)}`); onClose(); } catch { /* global toast */ }
  };
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Next follow-up">
      <DateField label="Follow up on" value={day} onChange={setDay} />
      <Button label="Save" full loading={w.patch.isPending} onPress={save} />
    </BottomSheet>
  );
}

/** "Client wants it later" — parked to a revisit date (web LaterControls). */
function LaterSheet({ o, visible, onClose }: { o: OpportunityView; visible: boolean; onClose: () => void }) {
  const w = useOpportunityWrite(o.id);
  const [revisitOn, setRevisitOn] = useState(o.later?.revisitOn || istDay(90));
  const [reason, setReason] = useState(o.later?.reason ?? "");
  useEffect(() => { if (visible) { setRevisitOn(o.later?.revisitOn || istDay(90)); setReason(o.later?.reason ?? ""); } }, [visible]);
  const save = async () => {
    if (w.later.isPending) return;
    if (!revisitOn || revisitOn <= istDay()) return toast.error("Pick a revisit date after today.");
    try {
      await w.later.mutateAsync({ action: "park", revisitOn, reason: reason.trim() });
      toast.success(`Parked until ${fmtDate(revisitOn)} — you'll be reminded before then`);
      onClose();
    } catch { /* global toast */ }
  };
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Client wants it later">
      <DateField label="Revisit on" value={revisitOn} onChange={setRevisitOn} />
      <TextField label="What the client said" value={reason} onChangeText={setReason} placeholder="e.g. After Diwali / when the FD matures" />
      <Button label="Park it" full loading={w.later.isPending} onPress={save} />
    </BottomSheet>
  );
}

function LostSheet({ o, visible, onClose }: { o: OpportunityView; visible: boolean; onClose: () => void }) {
  const w = useOpportunityWrite(o.id);
  const [reason, setReason] = useState(OPPORTUNITY_LOST_REASONS[0]);
  const [revisitOn, setRevisitOn] = useState("");
  const save = async () => {
    if (w.advance.isPending) return;
    if (revisitOn && revisitOn <= istDay()) return toast.error("Pick a revisit date after today, or leave it blank.");
    try {
      await w.advance.mutateAsync({ to: "lost", lostReason: reason, revisitOn: revisitOn || null });
      toast.success("Marked lost");
      onClose();
    } catch { /* global toast */ }
  };
  return (
    <BottomSheet visible={visible} onClose={onClose} title={`Mark lost — ${o.productLabel}`}>
      {OPPORTUNITY_LOST_REASONS.map((r) => (
        <Pressable key={r} style={styles.option} onPress={() => setReason(r)} accessibilityRole="radio" accessibilityState={{ selected: reason === r }}>
          <Feather name={reason === r ? "check-circle" : "circle"} size={16} color={reason === r ? palette.brand : palette.faint} />
          <Text style={{ flex: 1 }}>{r}</Text>
        </Pressable>
      ))}
      <View style={{ height: spacing.sm }} />
      <DateField label="Revisit on (optional)" value={revisitOn} onChange={setRevisitOn} help="A follow-up task on that day, to ask again." />
      <Button label="Mark lost" variant="danger" full loading={w.advance.isPending} onPress={save} />
    </BottomSheet>
  );
}

const hasNeeds = (n: OpportunityView["needsAnalysis"]) => !!n && (n.coverNeeded != null || n.annualIncome != null);

/** Insurance needs analysis (web NeedsAnalysisDialog): income and cover needed, before a quote. Notes kept as they are. */
function NeedsSheet({ o, onClose }: { o: OpportunityView; onClose: () => void }) {
  const w = useOpportunityWrite(o.id);
  const n = o.needsAnalysis ?? {};
  const str = (v: number | null | undefined) => (v != null ? String(v) : "");
  const [f, setF] = useState({ annualIncome: str(n.annualIncome), dependants: str(n.dependants), existingCover: str(n.existingCover), coverNeeded: str(n.coverNeeded), liabilities: str(n.liabilities) });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v.replace(/[^0-9.]/g, "") }));
  const save = async () => {
    if (!f.annualIncome.trim() && !f.coverNeeded.trim()) return toast.error("Record at least the income or the cover needed.");
    try {
      await w.patch.mutateAsync({ needsAnalysis: {
        annualIncome: numOrNull(f.annualIncome), dependants: numOrNull(f.dependants), existingCover: numOrNull(f.existingCover),
        coverNeeded: numOrNull(f.coverNeeded), liabilities: numOrNull(f.liabilities), notes: n.notes ?? null,
      } });
      toast.success("Needs analysis saved");
      onClose();
    } catch { /* global toast */ }
  };
  return (
    <BottomSheet visible onClose={onClose} title={`Needs analysis — ${o.productLabel}`} scroll>
      <View style={styles.pair}>
        <View style={{ flex: 1 }}><TextField label="Annual income (₹)" value={f.annualIncome} onChangeText={set("annualIncome")} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><TextField label="Cover needed (₹)" value={f.coverNeeded} onChangeText={set("coverNeeded")} keyboardType="decimal-pad" /></View>
      </View>
      <View style={styles.pair}>
        <View style={{ flex: 1 }}><TextField label="Existing cover (₹)" value={f.existingCover} onChangeText={set("existingCover")} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><TextField label="Dependants" value={f.dependants} onChangeText={set("dependants")} keyboardType="number-pad" /></View>
      </View>
      <TextField label="Loans / liabilities (₹)" value={f.liabilities} onChangeText={set("liabilities")} keyboardType="decimal-pad" />
      <Button label="Save" full loading={w.patch.isPending} onPress={save} />
    </BottomSheet>
  );
}

/** Approve the order: the journey moves to "RTA data check" with a task to check it. */
function ApproveSheet({ o, staff, visible, onClose }: { o: OpportunityView; staff: Staff[]; visible: boolean; onClose: () => void }) {
  const w = useOpportunityWrite(o.id);
  const [assigneeId, setAssigneeId] = useState<string | null>(o.ownerId);
  const [dueOn, setDueOn] = useState(istDay(3));
  const save = async () => {
    try {
      await w.review.mutateAsync({ decision: "approve", assigneeId: assigneeId ?? undefined, dueOn });
      toast.success("Transaction approved — RTA data check task created");
      onClose();
    } catch { /* global toast */ }
  };
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Approve transaction — RTA data check">
      <SelectField label="Who checks the RTA data" value={assigneeId} placeholder="The opportunity's owner" options={staff.map((s) => ({ value: s.id, label: s.name }))} onChange={setAssigneeId} />
      <DateField label="Check by" value={dueOn} onChange={setDueOn} />
      <Button label="Approve and create task" full loading={w.review.isPending} onPress={save} />
    </BottomSheet>
  );
}

function RejectSheet({ o, visible, onClose }: { o: OpportunityView; visible: boolean; onClose: () => void }) {
  const w = useOpportunityWrite(o.id);
  const [why, setWhy] = useState("");
  const save = async () => {
    if (!why.trim()) return toast.error("Say why the transaction was rejected.");
    try {
      await w.review.mutateAsync({ decision: "reject", remarks: why.trim() });
      toast.success("Rejected — sent back to Transaction placed");
      setWhy("");
      onClose();
    } catch { /* global toast */ }
  };
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Reject transaction">
      <TextField label="Why was it rejected?" required value={why} onChangeText={setWhy} multiline />
      <Button label="Reject transaction" variant="danger" full loading={w.review.isPending} onPress={save} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  stages: { gap: spacing.xs, paddingVertical: spacing.sm },
  stage: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: palette.surfaceSunken },
  stageCur: { backgroundColor: palette.brandLight },
  fu: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 44 },
  clientLink: { minHeight: 32, justifyContent: "center", alignSelf: "flex-start" },
  laterBox: { backgroundColor: palette.surfaceSunken, borderRadius: radius.md, padding: spacing.md, gap: 4, marginTop: spacing.xs },
  gate: { marginTop: spacing.sm, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: palette.warning + "66", backgroundColor: palette.warning + "10" },
  gateRow: { flexDirection: "row", gap: spacing.sm, alignItems: "flex-start", paddingVertical: 2 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.md },
  row: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
  conflict: { gap: spacing.sm, marginBottom: spacing.md },
  note: { marginBottom: spacing.md },
  pair: { flexDirection: "row", gap: spacing.md },
  quoteSep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line, paddingTop: spacing.md },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  option: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.lineSoft },
});
