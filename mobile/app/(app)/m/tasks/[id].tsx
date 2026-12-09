/**
 * Task page — the live CRM's task page for the phone (web TaskDetailDrawer).
 *
 * Title + status / priority (tap to change), snooze, the approval loop
 * (completing a task that needs approval sends it for approval), "Need
 * information" (ask — the task waits, blocked — and answer), the request a
 * financial task carries, "How we do this" (the firm's SOPs), sub-tasks,
 * related records (link / unlink through /related), and comments
 * (/comments — the old remarks column is read-only "Earlier notes"; writing
 * it would replace the whole work log). Entry date and closed date as on web.
 *
 * Approve / Reject are offered to whoever the server lets sign off: the task's
 * creator or a task.edit.all user (PATCH approvalAction). Sub-task changes are
 * written to the cached task first, so two quick taps never send a stale list
 * that undoes the first. Tap a sub-task to give it an owner, a date or a remark.
 *
 * Collaborators (CRM 0301) work on the task with the assignee; the assignee,
 * the creator or a task.edit.all user changes who is on it (others see the
 * names). A comment's author may edit or delete it. Files: open (shared to
 * the phone's apps), attach (camera / photos / files — several at once with
 * the taskAttachmentsMulti flag), and remove your own.
 */

import { celebrate } from "../../../../src/components/Celebration";
import React, { useState } from "react";
import { View, ScrollView, StyleSheet, Pressable, KeyboardAvoidingView } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import Animated, { FadeIn } from "react-native-reanimated";
import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { ScreenHeader } from "../../../../src/components/ui/ScreenHeader";
import { Card } from "../../../../src/components/ui/Card";
import { Text } from "../../../../src/components/ui/Text";
import { Button } from "../../../../src/components/ui/Button";
import { TextField } from "../../../../src/components/ui/TextField";
import { SelectField } from "../../../../src/components/ui/SelectField";
import { DateField } from "../../../../src/components/form/DateField";
import { SearchBar } from "../../../../src/components/ui/SearchBar";
import { StatusPill } from "../../../../src/components/ui/StatusPill";
import { BottomSheet } from "../../../../src/components/ui/BottomSheet";
import { LoadingState, ErrorState } from "../../../../src/components/states";
import { toneColors } from "../../../../src/theme";
import { SectionHeading } from "../../../../src/components/ui/SectionHeading";
import { confirmDelete } from "../../../../src/lib/confirm";
import { toast } from "../../../../src/lib/toast";
import { useMe, hasCap } from "../../../../src/api/me";
import { useTeam } from "../../../../src/features/team/api";
import { useSearch } from "../../../../src/features/search/api";
import {
  useTask, useUpdateTask, useDeleteTask, useTaskComments, useAddTaskComment, useTaskRelated, useInfoRequest,
  useEditTaskComment, useDeleteTaskComment, useTaskAttachments, useDeleteTaskAttachment,
  TASK_PRIORITY_TONE, TASK_STATUSES, TASK_PRIORITIES, slaInfo, checklistProgress,
  type ChecklistItem, type Task, type TaskLink, type TaskComment,
} from "../../../../src/features/tasks/api";
import { CollaboratorPicker } from "../../../../src/features/tasks/CollaboratorPicker";
import { collaboratorsOf, cleanCollaborators, worksOnTask } from "../../../../src/features/tasks/collaborators";
import { canEditComment, keptMentions, wasEdited } from "../../../../src/features/tasks/comment-edit";
import { TASK_ATTACHMENTS_FLAG, fileSize, pickTaskFiles, uploadSummary, uploadTaskFiles, type PickSource, type TaskAttachment } from "../../../../src/features/tasks/attachments";
import { modeOptions } from "../../../../src/features/tasks/request-lines";
import { downloadAndShare } from "../../../../src/lib/download";
import { titleCase, fmtDate, timeAgo, inr, parseDate } from "../../../../src/lib/format";
import { normalizeChecklist } from "../../../../src/features/tasks/normalize";
import { REQUEST_TYPE_BY_KEY, CATEGORY_LABEL, FREQUENCIES, categoryOfType } from "../../../../src/features/tasks/request-types";
import { taskStatusBadge } from "../../../../src/lib/status";
import { palette, radius, spacing, fontWeight } from "../../../../src/theme/tokens";
import { asIcon } from "../../../../src/lib/icons";

// The web's four sub-task states; completing one stamps doneAt.
const CHECK_CYCLE: Record<string, ChecklistItem["status"]> = { not_started: "in_progress", in_progress: "completed", completed: "not_started", assigned_to_other: "completed" };
const CHECK_ICON: Record<string, string> = { not_started: "circle", in_progress: "loader", completed: "check-circle", assigned_to_other: "user" };
const CHECK_LABEL: Record<string, string> = { not_started: "Not started", in_progress: "In progress", completed: "Completed", assigned_to_other: "Assigned to other" };
const FREQ_LABEL: Record<string, string> = Object.fromEntries(FREQUENCIES);
/** A stored task type in words — a request's own label ("Policy renewal"), else the type itself. */
const typeLabel = (t?: string | null) => (t ? REQUEST_TYPE_BY_KEY[t]?.label ?? (t === "non_financial" ? "Non-financial" : titleCase(t)) : "");
/** The PATCH's checklist schema: no empty text, remark a string or absent (never null). */
const cleanChecklist = (items: ChecklistItem[]) => items
  .filter((c) => c && typeof c.text === "string" && c.text.trim())
  .map(({ remark, ...c }) => ({ ...c, id: String(c.id).slice(0, 64), text: c.text.slice(0, 500), done: !!(c.done || c.status === "completed"), ...(typeof remark === "string" ? { remark: remark.slice(0, 2000) } : {}) }));
const LINK_ICON: Record<TaskLink["kind"], string> = { client: "user", lead: "trending-up", meeting: "calendar", request: "life-buoy" };
const LINK_FIELD: Record<TaskLink["kind"], string> = { client: "relatedInvestorId", lead: "relatedLeadId", meeting: "relatedMeetingId", request: "relatedServiceRequestId" };
const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
/** A web /dashboard link as the app's screen; "#" (not in your book) opens nothing. */
const mobileHref = (href?: string | null) => (typeof href === "string" && href.startsWith("/dashboard/") ? href.replace("/dashboard/", "/m/") : null);
/** SOP markdown as plain reading text (never HTML). */
const plainMarkdown = (md?: string | null) => String(md ?? "").replace(/^#{1,6}\s*/gm, "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/^\s*[-*]\s+/gm, "• ").trim();

export default function TaskDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { data: task, isLoading, isError, error, refetch } = useTask(id);
  const { data: me } = useMe();
  const team = useTeam();
  const update = useUpdateTask(id!);
  const del = useDeleteTask();
  const comments = useTaskComments(id);
  const addComment = useAddTaskComment(id!);
  const related = useTaskRelated(id);
  const info = useInfoRequest(id!);
  const qc = useQueryClient();
  const [editItem, setEditItem] = useState<ChecklistItem | null>(null);
  const [statusSheet, setStatusSheet] = useState(false);
  const [prioSheet, setPrioSheet] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [newItem, setNewItem] = useState("");
  const [comment, setComment] = useState("");
  const [answer, setAnswer] = useState("");
  const [openSop, setOpenSop] = useState<string | null>(null);
  const editComment = useEditTaskComment(id!);
  const deleteComment = useDeleteTaskComment(id!);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const files = useTaskAttachments(id);
  const deleteFile = useDeleteTaskAttachment(id!);
  const [attachOpen, setAttachOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);

  if (isLoading) return <View style={styles.screen}><ScreenHeader title="Task" /><LoadingState /></View>;
  if (isError || !task) return <View style={styles.screen}><ScreenHeader title="Task" /><ErrorState message={(error as any)?.message} onRetry={() => refetch()} /></View>;

  const myId = me?.user?.id;
  const canViewAll = hasCap(me?.capabilities, "task.view.all");
  const canEditAll = hasCap(me?.capabilities, "task.edit.all");
  /** The server's approver: the task's creator, or anyone with task.edit.all. */
  const isApprover = (!!myId && myId === task.createdById) || canEditAll;
  /** DELETE is the owner's (assignee / creator) or a task.edit.all user's. */
  const canDelete = canEditAll || (!!myId && (myId === task.assigneeId || myId === task.createdById));
  const status = taskStatusBadge(task.status);
  const done = task.status === "completed";
  const closed = done || task.status === "cancelled";
  const sla = slaInfo(task);
  const checklist: ChecklistItem[] = task.meta?.checklist ?? [];
  const cl = checklistProgress(task);
  const earlier = parseRemarks(task.remarks);
  const nameOf = (uid?: string | null) => (uid ? team.data?.rows?.find((u) => u.id === uid)?.name ?? null : null);
  const ir = task.meta?.infoRequest;
  const irOpen = !!ir && !ir.answer;
  const canAnswer = irOpen && (myId === ir!.askedToId || myId === task.createdById || canViewAll);
  const canAsk = !irOpen && !closed && myId === task.assigneeId;
  const pendingApproval = task.approvalStatus === "pending";
  const canApprove = pendingApproval && isApprover;
  /** Completing goes for sign-off unless the approver completes it themselves. */
  const needsSignOff = !!task.requiresApproval && task.approvalStatus !== "approved" && !isApprover;
  const request = task.meta?.request;
  const category = categoryOfType(task.type);
  const reqType = task.type ? REQUEST_TYPE_BY_KEY[task.type] : undefined;

  const patch = (p: any, onDone?: (r: any) => void) => { Haptics.selectionAsync().catch(() => {}); update.mutate(p, { onSuccess: onDone }); };
  /** Completing a task that needs approval sends it for approval instead. */
  const complete = () => patch({ status: "completed" }, (r: Task | null) => {
    if (r && r.status !== "completed" && r.approvalStatus === "pending") toast.success("Sent for approval");
    else if (r?.status === "completed") celebrate();
  });
  const setStatus = (s: string) => { setStatusSheet(false); s === "completed" ? complete() : patch({ status: s }); };
  const setPriority = (p: string) => { setPrioSheet(false); patch({ priority: p }); };
  const snooze = (days: number) => {
    // Postgres text ("2026-11-20 03:30:00+00") parses too; a bad date snoozes from now.
    const base = new Date((parseDate(task.dueAt) ?? new Date()).getTime());
    base.setDate(base.getDate() + days);
    patch({ dueAt: base.toISOString() }, () => toast.success(`Due ${fmtDate(base.toISOString())}`));
  };
  /** The list as it is NOW (the cache, not this render) — so quick taps build on each other. */
  // The cache holds the raw row (select normalises on read), so normalise it here too.
  const currentChecklist = (): ChecklistItem[] => {
    const cached = qc.getQueryData<Task>(["task", id])?.meta?.checklist;
    return cached === undefined ? checklist : normalizeChecklist(cached);
  };
  const saveChecklist = (items: ChecklistItem[]) => {
    const prev = qc.getQueryData<Task>(["task", id]);
    const clean = cleanChecklist(items) as ChecklistItem[];
    qc.setQueryData<Task>(["task", id], (t) => (t ? { ...t, meta: { ...((t.meta && typeof t.meta === "object") ? t.meta : {}), checklist: clean } } : t));
    update.mutate({ checklist: clean } as any, { onError: () => { if (prev) qc.setQueryData(["task", id], prev); } });
  };
  const cycleItem = (item: ChecklistItem) => saveChecklist(currentChecklist().map((c) => {
    if (c.id !== item.id) return c;
    const next = CHECK_CYCLE[c.status ?? (c.done ? "completed" : "not_started")];
    return { ...c, status: next, done: next === "completed", doneAt: next === "completed" ? new Date().toISOString() : null };
  }));
  const removeItem = (item: ChecklistItem) => saveChecklist(currentChecklist().filter((c) => c.id !== item.id));
  const addItem = () => { const t = newItem.trim(); if (!t) return; saveChecklist([...currentChecklist(), { id: newId(), text: t.slice(0, 500), status: "not_started", done: false }]); setNewItem(""); };
  const saveItem = (next: ChecklistItem) => { setEditItem(null); saveChecklist(currentChecklist().map((c) => (c.id === next.id ? next : c))); };
  const postComment = () => { const b = comment.trim(); if (!b) return; addComment.mutate(b.slice(0, 5000), { onSuccess: () => setComment("") }); };
  const sendAnswer = () => { const a = answer.trim(); if (!a) return; info.mutate({ action: "answer", answer: a }, { onSuccess: () => { setAnswer(""); toast.success("Answered — the task is back with its owner"); } }); };
  const onDelete = () => confirmDelete({ title: "Delete task?", message: "It moves to Trash — you can restore it later." }, () => del.mutate(id!, { onSuccess: () => router.back() }));
  const allDone = checklist.length > 0 && checklist.every((c) => c.status === "completed" || c.done);
  const people = (team.data?.rows ?? []).filter((u) => (u.status ?? "active") === "active").map((u) => ({ value: u.id, label: u.id === myId ? `${u.name ?? "—"} (me)` : u.name ?? "—" }));

  // ── Collaborators ──
  const collaborators = collaboratorsOf(task);
  /** The server's rule: the assignee, the creator or task.edit.all changes who is on it. */
  const mayChangeWorkers = canEditAll || (!!myId && (myId === task.assigneeId || myId === task.createdById));
  const setCollaborators = (ids: string[]) => {
    const next = cleanCollaborators(ids, task.assigneeId);
    const prev = qc.getQueryData<Task>(["task", id]);
    qc.setQueryData<Task>(["task", id], (t) => (t ? { ...t, collaboratorIds: next } : t));
    Haptics.selectionAsync().catch(() => {});
    update.mutate({ collaboratorIds: next } as any, {
      onError: (e: any) => { if (prev) qc.setQueryData(["task", id], prev); toast.error(e?.message ?? "Couldn't change who works on it"); },
    });
  };

  // ── Comments: edit / delete your own ──
  const saveEdit = (c: TaskComment) => {
    const body = editing?.text.trim();
    if (!editing || !body) return;
    if (body === c.body) { setEditing(null); return; }
    const team_ = (team.data?.rows ?? []).map((u) => ({ id: u.id, name: u.name }));
    editComment.mutate({ commentId: c.id, body: body.slice(0, 5000), mentions: keptMentions(c.mentions, body, team_).slice(0, 30) }, {
      onSuccess: () => setEditing(null),
      // The editor stays open, so nothing typed is lost.
      onError: (e: any) => toast.error(e?.message ?? "Couldn't save the comment"),
    });
  };
  const removeComment = (c: TaskComment) => confirmDelete({ title: "Delete this comment?", confirmLabel: "Delete" }, () =>
    deleteComment.mutate(c.id, { onError: (e: any) => toast.error(e?.message ?? "Couldn't delete the comment") }));

  // ── Files ──
  const multiFiles = me?.license?.featureFlags?.[TASK_ATTACHMENTS_FLAG] === true;
  /** Who the server lets attach: whoever works on it, its creator, or task.edit.all. */
  const mayAttach = canEditAll || (!!myId && (worksOnTask(task, myId) || myId === task.createdById));
  /** Resolves true when every picked file uploaded. */
  const attach = async (source: PickSource): Promise<boolean> => {
    setAttachOpen(false);
    let picked;
    try { picked = await pickTaskFiles(source, multiFiles); }
    catch (e: any) { toast.error(e?.message ?? "Couldn't open the picker"); return false; }
    if (!picked.length) return false;
    setUploading(true);
    try {
      const r = await uploadTaskFiles(id!, picked);
      const sum = uploadSummary(r);
      sum.ok ? toast.success(sum.message) : toast.error(sum.message);
      return sum.ok;
    } finally {
      setUploading(false);
      qc.invalidateQueries({ queryKey: ["task-attachments", id] });
    }
  };
  /** Ops' proof of work in one go: photograph the form / receipt, attach it, complete. */
  const scanAndComplete = async () => { if (await attach("camera")) complete(); };
  const openFile = async (a: TaskAttachment) => {
    setOpening(a.id);
    try { await downloadAndShare(`/api/tasks/${id}/attachments/${a.id}/download`, a.fileName || "attachment", a.contentType || "application/octet-stream"); }
    catch (e: any) { toast.error(e?.message ?? "Couldn't open the file"); }
    finally { setOpening(null); }
  };
  const removeFile = (a: TaskAttachment) => confirmDelete({ title: `Remove ${a.fileName}?`, message: "The file is removed from this task.", confirmLabel: "Remove" }, () =>
    deleteFile.mutate(a.id, { onError: (e: any) => toast.error(e?.message ?? "Couldn't remove the file") }));

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Task" subtitle={typeLabel(task.type) || undefined} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing["3xl"] }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Animated.View entering={FadeIn.duration(240)}>
          <Card style={{ borderLeftWidth: 4, borderLeftColor: toneColors(status.tone).fg }}>
            <Text variant="title">{task.title ?? "Task"}</Text>
            <View style={styles.badgeRow}>
              <Pressable accessibilityRole="button" accessibilityLabel={`Status: ${status.label}. Change status`} onPress={() => setStatusSheet(true)}><StatusPill label={status.label} tone={status.tone} /></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Change priority" onPress={() => setPrioSheet(true)}>{task.priority ? <StatusPill label={titleCase(task.priority)} tone={TASK_PRIORITY_TONE[task.priority] ?? "neutral"} dot={false} /> : <StatusPill label="Set priority" tone="neutral" dot={false} />}</Pressable>
              {sla ? <StatusPill label={sla.label} tone={sla.tone} dot={false} /> : null}
              {pendingApproval ? <StatusPill label="Awaiting approval" tone="warning" dot={false} /> : task.approvalStatus === "rejected" ? <StatusPill label="Reopened for changes" tone="danger" dot={false} /> : task.approvalStatus === "approved" ? <StatusPill label="Approved" tone="success" dot={false} /> : null}
            </View>
            {task.approvalStatus === "rejected" && task.approvalNote ? <Text variant="caption" style={{ marginTop: spacing.sm, color: palette.danger }}>“{task.approvalNote}”</Text> : null}
          </Card>

          {/* Need information */}
          {irOpen ? (
            <View style={[styles.banner, { borderColor: palette.warning, backgroundColor: palette.warning + "12" }]}>
              <Text variant="caption" style={{ fontWeight: fontWeight.semibold }}>
                {ir!.askedByName ?? nameOf(ir!.askedById) ?? "Someone"} needs information from {ir!.askedToName ?? nameOf(ir!.askedToId) ?? "you"} · {timeAgo(ir!.askedAt)}
              </Text>
              <Text variant="body">{ir!.question}</Text>
              {canAnswer ? (
                <>
                  <TextField label="" value={answer} onChangeText={setAnswer} placeholder="Your answer…" multiline />
                  <Button label="Send answer" size="sm" loading={info.isPending} onPress={sendAnswer} />
                </>
              ) : null}
            </View>
          ) : null}

          {/* Approval */}
          {canApprove ? (
            <View style={[styles.row2, { marginTop: spacing.lg }]}>
              <View style={{ flex: 1 }}><Button label="Approve" full loading={update.isPending} onPress={() => patch({ approvalAction: "approve" }, () => toast.success("Approved"))} /></View>
              <View style={{ flex: 1 }}><Button label="Reject" variant="secondary" full onPress={() => setRejectOpen(true)} /></View>
            </View>
          ) : null}

          {!closed && !pendingApproval ? (
            <Button label={needsSignOff ? "Submit for approval" : allDone ? "All points done — mark complete" : "Mark complete"} icon={<Feather name="check" size={16} color={palette.white} />} onPress={complete} loading={update.isPending} full style={{ marginTop: spacing.lg }} />
          ) : null}
          {!closed && !pendingApproval && mayAttach ? (
            <Button label={needsSignOff ? "Scan & submit" : "Scan & complete"} variant="secondary" icon={<Feather name="camera" size={16} color={palette.ink} />} onPress={scanAndComplete} loading={uploading} full style={{ marginTop: spacing.sm }} />
          ) : null}

          {!closed ? (
            <View style={styles.snoozeRow}>
              <Text variant="caption" tone="muted" style={{ marginRight: spacing.xs }}>Snooze:</Text>
              <SnoozeBtn label="+1d" onPress={() => snooze(1)} />
              <SnoozeBtn label="+1w" onPress={() => snooze(7)} />
              <SnoozeBtn label="+1m" onPress={() => snooze(30)} />
              {canAsk ? <Pressable onPress={() => setAskOpen(true)} hitSlop={6} accessibilityRole="button" style={[styles.snooze, { marginLeft: "auto" }]}><Text variant="caption" style={{ color: palette.brand, fontWeight: fontWeight.semibold }}>Need information</Text></Pressable> : null}
            </View>
          ) : null}

          <View style={[styles.row2, { marginTop: spacing.md }]}>
            <View style={{ flex: 1 }}><Button label="Edit" variant="secondary" full icon={<Feather name="edit-2" size={16} color={palette.ink} />} onPress={() => router.push(`/m/tasks/new?editId=${id}` as any)} /></View>
            {canDelete ? <View style={{ flex: 1 }}><Button label="Delete" variant="secondary" full loading={del.isPending} icon={<Feather name="trash-2" size={16} color={palette.danger} />} onPress={onDelete} /></View> : null}
          </View>

          <Card flat style={{ padding: 0, marginTop: spacing.lg }}>
            <Field label="Type" value={typeLabel(task.type)} />
            <Field label="Assigned to" value={task.assignee ?? nameOf(task.assigneeId)} />
            <Field label="Entry date" value={fmtDate(task.entryDate)} />
            <Field label="Due" value={fmtDate(task.dueAt)} />
            <Field label="SLA due" value={fmtDate(task.slaDueAt)} last={!done} />
            {done ? <Field label="Closed date" value={fmtDate(task.completedAt)} last /> : null}
          </Card>

          {mayChangeWorkers || collaborators.length ? (
            <Card style={{ marginTop: spacing.lg, paddingBottom: 0 }}>
              <CollaboratorPicker value={collaborators} onChange={setCollaborators} people={people} exclude={task.assigneeId} readOnly={!mayChangeWorkers} nameOf={nameOf} />
            </Card>
          ) : null}

          {category !== "general" ? (
            <Card style={{ marginTop: spacing.lg }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap" }}>
                <StatusPill label={CATEGORY_LABEL[category]} tone="neutral" size="sm" dot={false} />
                <Text variant="body" style={{ fontWeight: fontWeight.semibold, flex: 1 }}>{reqType?.label ?? ((request?.lines?.length ?? 0) > 0 ? `${request!.lines!.length} request${request!.lines!.length === 1 ? "" : "s"}` : "Request type not chosen")}</Text>
              </View>
              {request?.kycMode ? <Text variant="body" style={{ marginTop: 4 }}>{request.kycMode === "online" ? "Online KYC" : "Physical KYC"}</Text> : null}
              {/* The request table (flag taskRequestTable): one line per request, each for the client or a family member. */}
              {(request?.lines ?? []).map((l, i) => (
                <Text key={`l${i}`} variant="caption" style={{ marginTop: 4 }}>
                  • {[REQUEST_TYPE_BY_KEY[l.requestKey]?.label ?? titleCase(l.requestKey), l.investorName ? `for ${l.investorName}` : null,
                    l.fromSchemeName ? `${l.fromSchemeName} →` : null, l.schemeName, l.amount != null ? inr(l.amount) : null,
                    l.allUnits ? "all units" : l.units != null ? `${l.units} units` : null, l.sipDay ? `day ${l.sipDay}` : null,
                    l.frequency ? FREQ_LABEL[l.frequency] ?? l.frequency : null, l.folio ? `${REQUEST_TYPE_BY_KEY[l.requestKey]?.category === "insurance" ? "policy" : "folio"} ${l.folio}` : null,
                    l.mode ? modeOptions(l.requestKey).find(([k]) => k === l.mode)?.[1] ?? titleCase(l.mode) : null, l.note || null].filter(Boolean).join(" · ")}
                </Text>
              ))}
              {(request?.rows ?? []).map((r: any, i: number) => (
                <Text key={i} variant="caption" style={{ marginTop: 4 }}>
                  • {[r.fromSchemeName ? `${r.fromSchemeName} →` : null, r.schemeName, r.amount != null ? inr(r.amount) : null, r.allUnits ? "all units" : r.units != null ? `${r.units} units` : null,
                    r.sipDay ? `day ${r.sipDay}` : null, r.frequency ? FREQ_LABEL[r.frequency] ?? r.frequency : null, r.folio ? `folio ${r.folio}` : null].filter(Boolean).join(" ")}
                </Text>
              ))}
              {/* An insurance request keeps the policy number in the folio slot and the premium / claim in the value. */}
              {request?.folio && !(request.rows ?? []).length ? <Text variant="caption" style={{ marginTop: 4 }}>{reqType?.labels?.folio ?? "Folio"}: {request.folio}</Text> : null}
              {task.meta?.boValue != null && Number.isFinite(Number(task.meta.boValue)) ? (
                <Text variant="caption" tone="muted" style={{ marginTop: 4 }}>
                  {(request?.rows?.length ?? 0) > 1 || (request?.lines?.length ?? 0) > 1 ? "Total" : (reqType?.labels?.amount ?? "Amount").replace(/\s*\(₹\)$/, "")} {inr(task.meta.boValue)}{task.meta.boChannel ? ` · ${titleCase(task.meta.boChannel)}` : ""}
                </Text>
              ) : task.meta?.boChannel ? <Text variant="caption" tone="muted" style={{ marginTop: 4 }}>Mode {titleCase(task.meta.boChannel)}</Text> : null}
              {task.meta?.businessEntryId ? <Text variant="caption" tone="muted">Booked as a Business entry</Text> : null}
            </Card>
          ) : null}

          {task.description ? (
            <Card style={{ marginTop: spacing.lg }}>
              <SectionHeading text="Description" icon="edit-3" style={{ marginTop: 0 }} />
              <Text variant="body">{task.description}</Text>
            </Card>
          ) : null}

          {task.sops?.length ? (
            <Card style={{ marginTop: spacing.lg }}>
              <SectionHeading text="How we do this" icon="book-open" style={{ marginTop: 0 }} />
              {task.sops.map((s) => (
                <View key={s.sopId} style={styles.logRow}>
                  <Pressable onPress={() => setOpenSop((v) => (v === s.sopId ? null : s.sopId))} style={{ flexDirection: "row", alignItems: "center", gap: spacing.xs }} accessibilityRole="button">
                    <Text variant="body" style={{ flex: 1, fontWeight: fontWeight.semibold }}>{s.title}</Text>
                    <Feather name={openSop === s.sopId ? "chevron-up" : "chevron-down"} size={16} color={palette.muted} />
                  </Pressable>
                  {openSop === s.sopId ? <Text variant="caption" style={{ marginTop: spacing.xs, lineHeight: 19 }}>{plainMarkdown(s.markdown)}</Text> : null}
                </View>
              ))}
            </Card>
          ) : null}

          <Card style={{ marginTop: spacing.lg }}>
            <SectionHeading text="Sub-tasks" icon="check-square" right={<>{cl.total > 0 ? <Text variant="caption" tone="muted">{cl.done}/{cl.total} done</Text> : null}</>} style={{ marginTop: 0 }} />
            {checklist.length === 0 ? <Text variant="caption" tone="muted">No sub-tasks yet.</Text> : checklist.map((item) => (
              <View key={item.id} style={styles.clRow}>
                <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: item.status === "completed" }} accessibilityLabel={item.text} onPress={() => cycleItem(item)} hitSlop={14}><Feather name={asIcon(CHECK_ICON[item.status ?? "not_started"] ?? "circle")} size={18} color={item.status === "completed" ? palette.success : palette.faint} /></Pressable>
                <Pressable style={{ flex: 1 }} onPress={() => setEditItem(item)} accessibilityRole="button" accessibilityHint="Owner, date and remark">
                  <Text variant="body" style={item.status === "completed" ? { textDecorationLine: "line-through", color: palette.faint } : undefined}>{item.text}</Text>
                  {item.actionDate || item.remark || item.assigneeId ? (
                    <Text variant="caption" tone="muted">{[item.assigneeId ? `→ ${nameOf(item.assigneeId) ?? item.assigneeName ?? "a teammate"}` : null, item.actionDate ? fmtDate(item.actionDate) : null, item.remark].filter(Boolean).join(" · ")}</Text>
                  ) : null}
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="Remove sub-task" onPress={() => removeItem(item)} hitSlop={14}><Feather name="x" size={15} color={palette.faint} /></Pressable>
              </View>
            ))}
            <View style={styles.addRow}>
              <View style={{ flex: 1 }}><TextField label="" value={newItem} onChangeText={setNewItem} placeholder="Add a sub-task…" /></View>
              <Button label="Add" size="sm" variant="secondary" onPress={addItem} />
            </View>
          </Card>

          <Card style={{ marginTop: spacing.lg }}>
            <SectionHeading text="Related" icon="link" right={<>{related.data?.canEdit ? <Text variant="caption" tone="brand" onPress={() => setLinkOpen(true)}>Link</Text> : null}</>} style={{ marginTop: 0 }} />
            {related.isError ? (
              <Pressable onPress={() => related.refetch()} accessibilityRole="button" style={styles.retryRow}>
                <Text variant="caption" tone="danger">Couldn't load links · Retry</Text>
              </Pressable>
            ) : (related.data?.links ?? []).length === 0 ? <Text variant="caption" tone="muted">{related.isLoading ? "Loading…" : "Nothing linked."}</Text> : related.data!.links.map((l) => {
              const href = mobileHref(l.href);
              return (
                <View key={`${l.kind}:${l.id}`} style={styles.clRow}>
                  <Feather name={asIcon(LINK_ICON[l.kind])} size={16} color={palette.brandDark} />
                  <Pressable style={{ flex: 1 }} disabled={!href} onPress={() => href && router.push(href as any)}>
                    <Text variant="body" style={{ color: href ? palette.ink : palette.muted }} numberOfLines={1}>{l.name}</Text>
                    <Text variant="caption" tone="muted" numberOfLines={1}>{titleCase(l.kind)}{l.sub ? ` · ${l.sub}` : ""}{href ? "" : " · Not in your book"}</Text>
                  </Pressable>
                  {l.fixed ? <Feather name="lock" size={14} color={palette.faint} />
                    : related.data?.canEdit ? <Pressable accessibilityRole="button" accessibilityLabel={`Unlink ${l.name}`} hitSlop={8} onPress={() => patch({ [LINK_FIELD[l.kind]]: null })}><Feather name="x" size={15} color={palette.faint} /></Pressable> : null}
                </View>
              );
            })}
          </Card>

          <Card style={{ marginTop: spacing.lg }}>
            <SectionHeading text="Attachments" icon="paperclip" right={<>{mayAttach ? <Text variant="caption" tone="brand" onPress={uploading ? undefined : () => setAttachOpen(true)}>{uploading ? "Uploading…" : "Attach"}</Text> : null}</>} style={{ marginTop: 0 }} />
            {files.isError ? (
              <Pressable onPress={() => files.refetch()} accessibilityRole="button" style={styles.retryRow}>
                <Text variant="caption" tone="danger">Couldn't load files · Retry</Text>
              </Pressable>
            ) : files.isLoading ? <Text variant="caption" tone="muted">Loading…</Text>
              : (files.data ?? []).length === 0 ? <Text variant="caption" tone="muted">No files.</Text>
              : files.data!.map((a) => (
                <View key={a.id} style={styles.clRow}>
                  <Feather name={a.contentType?.startsWith("image/") ? "image" : a.contentType?.includes("pdf") ? "file-text" : "file"} size={16} color={palette.brandDark} />
                  <Pressable style={{ flex: 1 }} onPress={() => openFile(a)} accessibilityRole="button" accessibilityHint="Opens the file">
                    <Text variant="body" numberOfLines={1}>{a.fileName}</Text>
                    <Text variant="caption" tone="muted" numberOfLines={1}>{opening === a.id ? "Opening…" : [fileSize(a.sizeBytes), a.uploaderName, fmtDate(a.createdAt)].filter(Boolean).join(" · ")}</Text>
                  </Pressable>
                  {canEditAll || (!!myId && a.uploadedBy === myId) ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${a.fileName}`} hitSlop={8} onPress={() => removeFile(a)}><Feather name="x" size={15} color={palette.faint} /></Pressable>
                  ) : null}
                </View>
              ))}
          </Card>

          <Card style={{ marginTop: spacing.lg }}>
            <SectionHeading text="Comments" icon="message-square" style={{ marginTop: 0 }} />
            {comments.isError ? (
              <Pressable onPress={() => comments.refetch()} accessibilityRole="button" style={styles.retryRow}>
                <Text variant="caption" tone="danger">Couldn't load comments · Retry</Text>
              </Pressable>
            ) : comments.isLoading ? <Text variant="caption" tone="muted">Loading…</Text>
              : (comments.data ?? []).length === 0 ? <Text variant="caption" tone="muted">No comments yet.</Text> : null}
            {(comments.data ?? []).map((c) => {
              const mine = canEditComment(c, myId);
              return (
                <View key={c.id} style={styles.logRow}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                    <Text variant="caption" tone="faint" style={{ flex: 1 }} numberOfLines={1}>{c.authorName ?? "—"} · {timeAgo(c.createdAt)}{wasEdited(c) ? " · edited" : ""}</Text>
                    {mine && editing?.id !== c.id ? (
                      <>
                        <Pressable accessibilityRole="button" accessibilityLabel="Edit comment" hitSlop={10} onPress={() => setEditing({ id: c.id, text: c.body })}><Feather name="edit-2" size={14} color={palette.muted} /></Pressable>
                        <Pressable accessibilityRole="button" accessibilityLabel="Delete comment" hitSlop={10} onPress={() => removeComment(c)}><Feather name="trash-2" size={14} color={palette.muted} /></Pressable>
                      </>
                    ) : null}
                  </View>
                  {editing?.id === c.id ? (
                    <>
                      <TextField label="" value={editing.text} onChangeText={(v) => setEditing({ id: c.id, text: v.slice(0, 5000) })} multiline />
                      <View style={[styles.row2, { justifyContent: "flex-end" }]}>
                        <Button label="Cancel" size="sm" variant="ghost" onPress={() => setEditing(null)} />
                        <Button label="Save" size="sm" loading={editComment.isPending} onPress={() => saveEdit(c)} />
                      </View>
                    </>
                  ) : <Text variant="caption">{c.body}</Text>}
                </View>
              );
            })}
            <View style={styles.addRow}>
              <View style={{ flex: 1 }}><TextField label="" value={comment} onChangeText={setComment} placeholder="Add a comment…" multiline /></View>
              <Button label="Post" size="sm" onPress={postComment} loading={addComment.isPending} />
            </View>
            {earlier.length ? (
              <>
                <Text variant="caption" tone="faint" style={{ marginTop: spacing.md }}>EARLIER NOTES</Text>
                {earlier.map((r, i) => (
                  <View key={i} style={styles.logRow}>
                    {r.header ? <Text variant="caption" tone="faint">{r.header}</Text> : null}
                    <Text variant="caption">{r.body}</Text>
                  </View>
                ))}
              </>
            ) : null}
          </Card>
        </Animated.View>
      </ScrollView>
      </KeyboardAvoidingView>

      <BottomSheet visible={statusSheet} onClose={() => setStatusSheet(false)} title="Set status">
        {TASK_STATUSES.map((s) => (
          <Pressable key={s.key} onPress={() => setStatus(s.key)} style={styles.option}>
            <Text variant="body" style={{ color: task.status === s.key ? palette.brand : palette.ink }}>{s.label}</Text>
            {task.status === s.key ? <Feather name="check" size={18} color={palette.brand} /> : null}
          </Pressable>
        ))}
      </BottomSheet>
      <BottomSheet visible={prioSheet} onClose={() => setPrioSheet(false)} title="Set priority">
        {TASK_PRIORITIES.map((p) => (
          <Pressable key={p.key} onPress={() => setPriority(p.key)} style={styles.option}>
            <Text variant="body" style={{ color: task.priority === p.key ? palette.brand : palette.ink }}>{p.label}</Text>
            {task.priority === p.key ? <Feather name="check" size={18} color={palette.brand} /> : null}
          </Pressable>
        ))}
      </BottomSheet>
      <AskSheet visible={askOpen} onClose={() => setAskOpen(false)} busy={info.isPending}
        people={(team.data?.rows ?? []).filter((u) => u.id !== myId && (u.status ?? "active") === "active").map((u) => ({ value: u.id, label: u.name ?? "—" }))}
        defaultTo={task.createdById && task.createdById !== myId ? task.createdById : null}
        onAsk={(question, askToId) => info.mutate({ action: "ask", question, ...(askToId ? { askToId } : {}) }, { onSuccess: () => { setAskOpen(false); toast.success("Asked — the task waits for the answer"); } })} />
      <RejectApprovalSheet visible={rejectOpen} onClose={() => setRejectOpen(false)} busy={update.isPending}
        onReject={(note) => patch({ approvalAction: "reject", ...(note ? { approvalNote: note } : {}) }, () => { setRejectOpen(false); toast.success("Sent back"); })} />
      <BottomSheet visible={attachOpen} onClose={() => setAttachOpen(false)} title={multiFiles ? "Attach files" : "Attach a file"}>
        <Button label="Take photo" variant="secondary" full icon={<Feather name="camera" size={15} color={palette.ink} />} onPress={() => attach("camera")} style={{ marginBottom: spacing.sm }} />
        <Button label={multiFiles ? "Photos" : "Photo"} variant="secondary" full icon={<Feather name="image" size={15} color={palette.ink} />} onPress={() => attach("library")} style={{ marginBottom: spacing.sm }} />
        <Button label={multiFiles ? "Files" : "File"} variant="secondary" full icon={<Feather name="file" size={15} color={palette.ink} />} onPress={() => attach("files")} />
      </BottomSheet>
      <LinkSheet visible={linkOpen} onClose={() => setLinkOpen(false)} onLink={(field, value) => { setLinkOpen(false); patch({ [field]: value }); }} />
      {editItem ? <SubtaskSheet item={editItem} people={people} onClose={() => setEditItem(null)} onSave={saveItem} /> : null}
    </View>
  );
}

/** One sub-task: its state, a teammate it is delegated to (they are notified and may open the task), a date and a remark. */
function SubtaskSheet({ item, people, onClose, onSave }: { item: ChecklistItem; people: { value: string; label: string }[]; onClose: () => void; onSave: (c: ChecklistItem) => void }) {
  const [status, setStatus] = useState<string>(item.status ?? (item.done ? "completed" : "not_started"));
  const [assigneeId, setAssigneeId] = useState<string>(item.assigneeId ?? "");
  const [actionDate, setActionDate] = useState<string>(item.actionDate ? String(item.actionDate).slice(0, 10) : "");
  const [remark, setRemark] = useState<string>(item.remark ?? "");
  const pickAssignee = (v: string) => {
    setAssigneeId(v);
    // The web's rule: delegating marks it "Assigned to other" (unless done); clearing undoes that.
    if (v && status !== "completed") setStatus("assigned_to_other");
    else if (!v && status === "assigned_to_other") setStatus("not_started");
  };
  const save = () => {
    const done = status === "completed";
    onSave({
      ...item,
      status: status as ChecklistItem["status"],
      done,
      doneAt: done ? item.doneAt ?? new Date().toISOString() : null,
      actionDate: actionDate || null,
      remark: remark.trim().slice(0, 2000),
      assigneeId: assigneeId || null,
    });
  };
  return (
    <BottomSheet visible onClose={onClose} title={item.text}>
      <ScrollView style={{ maxHeight: 460 }} keyboardShouldPersistTaps="handled">
        <View style={[styles.badgeRow, { marginTop: 0, marginBottom: spacing.md }]}>
          {Object.keys(CHECK_LABEL).map((k) => (
            <Pressable key={k} onPress={() => setStatus(k)} accessibilityRole="radio" accessibilityState={{ checked: status === k }}>
              <StatusPill label={CHECK_LABEL[k]} tone={status === k ? (k === "completed" ? "success" : k === "in_progress" ? "info" : k === "assigned_to_other" ? "violet" : "neutral") : "neutral"} dot={status === k} />
            </Pressable>
          ))}
        </View>
        <SelectField label="Assign to" value={assigneeId || null} placeholder="Task's assignee" options={[...(assigneeId ? [{ value: "", label: "Task's assignee" }] : []), ...people]} onChange={pickAssignee} />
        <DateField label="Date" value={actionDate} onChange={setActionDate} />
        <TextField label="Remark" value={remark} onChangeText={setRemark} multiline />
      </ScrollView>
      <Button label="Save" full onPress={save} />
    </BottomSheet>
  );
}

function AskSheet({ visible, onClose, onAsk, busy, people, defaultTo }: { visible: boolean; onClose: () => void; onAsk: (q: string, to: string | null) => void; busy: boolean; people: { value: string; label: string }[]; defaultTo: string | null }) {
  const [q, setQ] = useState("");
  const [to, setTo] = useState<string | null>(defaultTo);
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Need information">
      <TextField label="What do you need?" value={q} onChangeText={(v) => setQ(v.slice(0, 3000))} multiline required />
      <SelectField label="Ask" value={to} placeholder="Whoever created the task" options={people} onChange={setTo} />
      <Button label="Ask" full loading={busy} onPress={() => q.trim() && onAsk(q.trim(), to)} />
    </BottomSheet>
  );
}

function RejectApprovalSheet({ visible, onClose, onReject, busy }: { visible: boolean; onClose: () => void; onReject: (note: string) => void; busy: boolean }) {
  const [note, setNote] = useState("");
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Reject — send back">
      <TextField label="What needs fixing (optional)" value={note} onChangeText={(v) => setNote(v.slice(0, 2000))} multiline />
      <Button label="Send back" variant="danger" full loading={busy} onPress={() => onReject(note.trim())} />
    </BottomSheet>
  );
}

/** Link a client, lead, meeting or service request (GET /api/search). */
function LinkSheet({ visible, onClose, onLink }: { visible: boolean; onClose: () => void; onLink: (field: string, id: string) => void }) {
  const [q, setQ] = useState("");
  const s = useSearch(q);
  const d: any = s.data ?? {};
  const rows: Array<{ field: string; id: string; title: string; sub: string }> = [
    ...(d.investors ?? []).map((r: any) => ({ field: "relatedInvestorId", id: r.id, title: r.name, sub: "Client" })),
    ...(d.leads ?? []).map((r: any) => ({ field: "relatedLeadId", id: r.id, title: r.name, sub: "Lead" })),
    ...(d.meetings ?? []).map((r: any) => ({ field: "relatedMeetingId", id: r.id, title: r.subject ?? r.title ?? r.investor_name ?? "Meeting", sub: "Meeting" })),
    ...(d.serviceRequests ?? []).map((r: any) => ({ field: "relatedServiceRequestId", id: r.id, title: r.ticket_no ?? r.subject ?? "Service request", sub: `Service request${r.subject ? ` · ${r.subject}` : ""}` })),
  ];
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Link to this task">
      <SearchBar value={q} onChangeText={setQ} placeholder="Search clients, leads, meetings, requests…" />
      <ScrollView style={{ maxHeight: 360, marginTop: spacing.sm }} keyboardShouldPersistTaps="handled">
        {rows.map((r) => (
          <Pressable key={`${r.field}:${r.id}`} style={styles.option} onPress={() => { setQ(""); onLink(r.field, r.id); }}>
            <View style={{ flex: 1 }}><Text variant="body" numberOfLines={1}>{r.title}</Text><Text variant="caption" tone="muted" numberOfLines={1}>{r.sub}</Text></View>
            <Feather name="plus-circle" size={16} color={palette.brand} />
          </Pressable>
        ))}
      </ScrollView>
    </BottomSheet>
  );
}

function parseRemarks(raw?: string | null): { header: string; body: string }[] {
  if (!raw) return [];
  return raw.split(/\n\n+/).map((block) => {
    const m = block.match(/^\s*\[(.+?)\]\s*([\s\S]*)$/);
    return m ? { header: m[1], body: m[2].trim() } : { header: "", body: block.trim() };
  }).filter((e) => e.body || e.header);
}

function SnoozeBtn({ label, onPress }: { label: string; onPress: () => void }) {
  return <Pressable onPress={onPress} style={styles.snooze} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Snooze ${label}`}><Text variant="caption" style={{ color: palette.brand, fontWeight: fontWeight.semibold }}>{label}</Text></Pressable>;
}
function Field({ label, value, last }: { label: string; value?: string | null; last?: boolean }) {
  return (
    <View style={[styles.field, !last && styles.divider]}>
      <Text variant="label" tone="muted">{label}</Text>
      <Text variant="body" style={{ color: palette.ink, flex: 1, textAlign: "right" }} numberOfLines={2}>{value || "—"}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: palette.surfaceAlt },
  badgeRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.md, flexWrap: "wrap" },
  banner: { borderWidth: 1, borderRadius: radius.md, padding: spacing.md, gap: spacing.xs, marginTop: spacing.lg },
  row2: { flexDirection: "row", gap: spacing.md },
  snoozeRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.md },
  snooze: { backgroundColor: palette.brandLight, borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, minHeight: 36, justifyContent: "center" },
  retryRow: { minHeight: 44, justifyContent: "center" },
  clRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xs },
  addRow: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm, marginTop: spacing.sm },
  logRow: { paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.lineSoft, gap: 2, marginTop: spacing.xs },
  field: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md, padding: spacing.lg },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
  option: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: spacing.md, paddingHorizontal: spacing.sm },
});
