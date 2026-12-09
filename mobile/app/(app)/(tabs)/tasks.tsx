/**
 * Tasks tab — web parity. Count chips (Open / Due today / Overdue / SLA at risk),
 * scope tabs (All / To me / By me / To approve — the web's "Awaiting my
 * approval" view, ?approval=mine), a List / Kanban switch (separate from the
 * scope, as on the web: ?layout=kanban), search + a full filter & sort sheet.
 * The list loads 50 at a time (the API's page) and fetches more on scroll; the
 * board loads up to 300. The Kanban is the web's status board: long-press a
 * card to move it. In the list, the header slides away as you scroll down and
 * back as you scroll up; completing, snoozing or moving a task offers Undo
 * instead of asking first.
 */

import { router as navRouter } from "expo-router";
import React, { useState, useEffect, useMemo } from "react";
import { View, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useMe } from "../../../src/api/me";
import { ChangeRmSheet } from "../../../src/features/team/ChangeRmSheet";
import { useRouter, useLocalSearchParams } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { SearchBar } from "../../../src/components/ui/SearchBar";
import { Segmented } from "../../../src/components/ui/Segmented";
import { FAB } from "../../../src/components/ui/FAB";
import { Text } from "../../../src/components/ui/Text";
import { SkeletonList } from "../../../src/components/ui/Skeleton";
import { EmptyState, SearchEmptyState, ErrorState } from "../../../src/components/states";
import { TaskCard } from "../../../src/components/domain/TaskCard";
import { SwipeableTaskRow, refreshTaskQueries, undoTaskChange } from "../../../src/features/tasks/SwipeableTaskRow";
import { TaskFilters, EMPTY_TASK_FILTERS, countTaskFilters, type UiTaskFilters } from "../../../src/features/tasks/TaskFilters";
import { useTasks, useTaskKpis, tasksOf, TASK_STATUSES, type Task } from "../../../src/features/tasks/api";
import { KanbanBoard, type KanbanMoveOutcome } from "../../../src/components/domain/KanbanBoard";
import { LayoutSwitch } from "../../../src/components/ui/LayoutSwitch";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../../../src/api/client";
import { toast } from "../../../src/lib/toast";
import { fmtDate, titleCase } from "../../../src/lib/format";
import { useTeam } from "../../../src/features/team/api";
import { palette, radius, spacing, fontWeight } from "../../../src/theme/tokens";
import { CountChip, CountChipRow } from "../../../src/features/lists/CountChips";
import { CollapsingHeader, useCollapsingHeader } from "../../../src/features/lists/CollapsingHeader";
import { UndoToastHost } from "../../../src/features/lists/UndoToastHost";
import { statusMessage, statusUndo } from "../../../src/features/lists/taskUndo";
import { isPastDue } from "../../../src/lib/due";
import { collaboratorsOf } from "../../../src/features/tasks/collaborators";

type TaskView = "" | "to_me" | "by_me" | "approve";
/** The board shows at most this many (the web's Kanban cap). */
const BOARD_CAP = 300;
const ALL_STATUSES = TASK_STATUSES.map((s) => s.key).join(",");
/** The list's default — every unfinished task, the same set its count chips count. */
const UNFINISHED = "open,in_progress,blocked";
const STATUS_KEYS = new Set(TASK_STATUSES.map((s) => s.key));
type Due = "" | "today" | "overdue" | "sla_risk";

function useDebounced<T>(value: T, delay = 350): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), delay); return () => clearTimeout(t); }, [value, delay]);
  return v;
}

export default function TasksTab() {
  const router = useRouter();
  const params = useLocalSearchParams<{ due?: string; approval?: string; view?: string }>();
  const [search, setSearch] = useState("");
  const [view, setView] = useState<TaskView>("");
  const [layout, setLayout] = useState<"list" | "kanban">("list");
  const qc = useQueryClient();
  const [due, setDue] = useState<Due>("");
  useEffect(() => { if (["today", "overdue", "sla_risk"].includes(params.due ?? "")) setDue(params.due as Due); }, [params.due]);
  // A sign-off request links to "Awaiting my approval".
  useEffect(() => { if (params.approval === "mine" || params.approval === "pending") setView("approve"); }, [params.approval]);
  // Home's "Overdue tasks" opens the same list it counted: To me · Overdue.
  useEffect(() => { if (params.view === "to_me" || params.view === "by_me") setView(params.view as TaskView); }, [params.view]);
  const [filters, setFilters] = useState<UiTaskFilters>({ ...EMPTY_TASK_FILTERS });
  // Operations works a queue: breached SLAs first, then today's (until they pick another sort).
  const roles = useMe().data?.user.roles;
  const opsDesk = !!roles?.some((r) => r === "ops" || r === "back_office" || r === "service_team");
  useEffect(() => { if (opsDesk) setFilters((f) => (f.sort === "created" ? { ...f, sort: "sla" } : f)); }, [opsDesk]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const debounced = useDebounced(search);
  const rmOptions = useTeam().data?.rows ?? [];
  const isKanban = layout === "kanban";

  const apiFilters = useMemo(() => ({
    q: debounced,
    view: view === "approve" ? "" as const : view,
    approval: view === "approve" ? "mine" as const : "" as const,
    due: isKanban ? "" as Due : due,
    // The board shows every status, like the web's.
    status: filters.status.length ? filters.status.join(",") : isKanban ? ALL_STATUSES : UNFINISHED, priority: filters.priority.join(","), type: filters.type.join(","),
    department: filters.department.join(","), assignee: filters.assignee.join(","),
    created_from: filters.created_from, created_to: filters.created_to, sort: filters.sort,
  }), [debounced, view, due, filters, isKanban]);

  const { data, isLoading, isError, error, refetch, isRefetching, fetchNextPage, hasNextPage, isFetchingNextPage } = useTasks(apiFilters);
  const { data: kpis } = useTaskKpis(apiFilters);
  const tasks = useMemo(() => tasksOf(data), [data]);
  const total = data?.pages?.[0]?.total ?? tasks.length;
  // The board is every status at once: keep loading pages up to the cap.
  useEffect(() => {
    if (isKanban && hasNextPage && !isFetchingNextPage && tasks.length < BOARD_CAP) fetchNextPage().catch(() => {});
  }, [isKanban, hasNextPage, isFetchingNextPage, tasks.length]);
  const loadMore = () => { if (hasNextPage && !isFetchingNextPage) fetchNextPage().catch(() => {}); };
  const activeCount = countTaskFilters(filters);
  const ch = useCollapsingHeader();
  // The first open task carries the one-time swipe hint.
  const hintId = useMemo(() => tasks.find((t) => ["open", "in_progress", "blocked"].includes(t.status ?? "open"))?.id, [tasks]);
  const moveTask = async (t: Task, status: string): Promise<KanbanMoveOutcome | undefined> => {
    try {
      const r: any = await api.patch(`/api/tasks/${t.id}`, { status });
      // No confirmation first: the toast offers Undo (status back, and a
      // recurring task's next occurrence to Trash).
      const plan = statusUndo(t.status, status, r);
      return {
        message: statusMessage(status, r, TASK_STATUSES.find((s) => s.key === status)?.label ?? status),
        undo: plan ? () => undoTaskChange(qc, t.id, plan) : undefined,
      };
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't move the task");
      return undefined;
    } finally {
      // Awaited, so the board keeps the card where it was dropped until the fresh list lands.
      await refreshTaskQueries(qc);
    }
  };

  const toggleDue = (d: Due) => setDue((cur) => (cur === d ? "" : d));

  // Bulk select: long-press a row, tap others, then Complete / Reassign / Snooze.
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const togglePick = (id: string) => setPicked((s) => {
    const n = new Set(s ?? []);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const bulk = async (action: "status" | "assign" | "reschedule", value: string, done: string) => {
    if (!picked?.size) return;
    setBulkBusy(true);
    try {
      const r: any = await api.post("/api/tasks/bulk", { ids: [...picked], action, value });
      const n = Number(r?.updated) || 0, gated = Number(r?.sentForApproval) || 0;
      toast.success(`${done} ${n}${gated ? ` · ${gated} sent for approval` : ""}`);
      setPicked(null);
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't update the tasks");
    } finally {
      setBulkBusy(false);
      refreshTaskQueries(qc);
    }
  };
  /** Snooze = tomorrow 10:00 India time. */
  const snoozeTo = () => {
    const d = new Date(Date.now() + 330 * 60_000 + 86_400_000).toISOString().slice(0, 10);
    return new Date(`${d}T10:00:00+05:30`).toISOString();
  };

  const header = (
    <View style={styles.controls}>
      {/* The board's column chips carry the counts there, and "due" does not
          filter the board — so these show in the list only. */}
      {kpis && !isKanban && (
        <CountChipRow>
          <CountChip label="Open" value={num(kpis.open)} selected={due === ""} clearable={false} onPress={() => setDue("")} />
          <CountChip label="Due today" value={num(kpis.today)} selected={due === "today"} onPress={() => toggleDue("today")} />
          <CountChip label="Overdue" value={num(kpis.overdue)} tone="danger" selected={due === "overdue"} onPress={() => toggleDue("overdue")} />
          <CountChip label="SLA at risk" value={num(kpis.slaRisk)} selected={due === "sla_risk"} onPress={() => toggleDue("sla_risk")} />
        </CountChipRow>
      )}
      <Segmented<TaskView> options={[{ key: "", label: "All" }, { key: "to_me", label: "To me" }, { key: "by_me", label: "By me" }, { key: "approve", label: "To approve" }]} value={view} onChange={setView} />
      <SearchBar value={search} onChangeText={setSearch} placeholder="Search tasks…" />
      <View style={styles.toolbarRow}>
        <Pressable style={styles.filterBtn} onPress={() => setSheetOpen(true)}>
          <Feather name="sliders" size={15} color={activeCount ? palette.brand : palette.ink} />
          <Text style={{ fontWeight: fontWeight.medium, color: activeCount ? palette.brand : palette.ink }}>Filter & sort{activeCount ? ` · ${activeCount}` : ""}</Text>
        </Pressable>
        {activeCount > 0 ? <Pressable onPress={() => setFilters({ ...EMPTY_TASK_FILTERS })} hitSlop={8}><Text variant="caption" style={{ color: palette.danger }}>Clear</Text></Pressable> : null}
        {!isKanban && tasks.length ? (
          <Pressable accessibilityRole="button" onPress={() => setPicked((s) => (s ? null : new Set()))} hitSlop={8} style={{ minHeight: 36, justifyContent: "center", paddingHorizontal: spacing.xs }}>
            <Text style={{ fontWeight: fontWeight.medium, color: picked ? palette.danger : palette.brand }}>{picked ? "Cancel" : "Select"}</Text>
          </Pressable>
        ) : null}
        <LayoutSwitch value={layout} onChange={setLayout} />
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      {isLoading ? (<><View style={{ paddingHorizontal: spacing.lg }}>{header}</View><SkeletonList count={6} /></>)
      : isError && !tasks.length ? (<><View style={{ paddingHorizontal: spacing.lg }}>{header}</View><ErrorState message={(error as any)?.message} onRetry={() => refetch()} /></>)
      : isKanban ? (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: spacing.lg }}>
            {header}
            {total > tasks.length && !hasNextPage ? <Text variant="caption" tone="muted" style={{ marginBottom: spacing.sm }}>Showing {tasks.length} of {total} — narrow the filters to see the rest.</Text> : null}
          </View>
          <KanbanBoard<Task>
            columns={TASK_STATUSES.map((s) => ({ key: s.key, label: s.label, color: toneColor(s.tone) }))}
            items={tasks}
            // A status the board has no column for (an import's own word) sits under Open rather than vanishing.
            columnOf={(t) => (t.status && STATUS_KEYS.has(t.status) ? t.status : "open")}
            keyOf={(t) => t.id}
            onOpen={(t) => router.push(`/m/tasks/${t.id}` as any)}
            onMove={moveTask}
            renderCard={(t) => (
              <View style={{ gap: 2 }}>
                <Text variant="caption" style={{ fontWeight: fontWeight.semibold }} numberOfLines={2}>{t.title ?? "Task"}</Text>
                {t.investorName || t.leadName ? <Text variant="caption" tone="muted" numberOfLines={1}>{t.investorName ?? t.leadName}</Text> : null}
                <Text variant="caption" style={{ color: isPastDue(t.dueAt) && t.status !== "completed" ? palette.danger : palette.muted }} numberOfLines={1}>
                  {[t.dueAt ? `Due ${fmtDate(t.dueAt)}` : null, t.priority ? titleCase(t.priority) : null, withWorkers(t)].filter(Boolean).join(" · ")}
                </Text>
              </View>
            )}
          />
        </View>
      ) : (
        // The header floats over the list and slides away on scroll down.
        <View style={{ flex: 1, overflow: "hidden" }}>
          <FlashList
            data={tasks}
            keyExtractor={(t) => t.id}
            // Swipe right to complete, left to snooze or open the client / lead.
            renderItem={({ item }) => picked
              ? <TaskCard task={item} selected={picked.has(item.id)} onPress={() => togglePick(item.id)} onLongPress={() => togglePick(item.id)} />
              : <SwipeableTaskRow task={item} hintCandidate={item.id === hintId} onLongPress={() => togglePick(item.id)} />}
            extraData={picked}
            {...ch.listProps}
            ListHeaderComponent={ch.spacer}
            contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 96 }}
            refreshing={isRefetching && !isFetchingNextPage}
            onRefresh={() => refetch()}
            onEndReached={loadMore}
            onEndReachedThreshold={0.5}
            ListFooterComponent={isFetchingNextPage ? <ActivityIndicator style={{ paddingVertical: spacing.lg }} color={palette.brand} /> : null}
            ListEmptyComponent={debounced || activeCount || due ? <SearchEmptyState query={debounced || "these filters"} />
              : view === "approve" ? <EmptyState icon="check-circle" title="Nothing to approve" />
              : <EmptyState icon="check-square" title="No tasks" message="You're all caught up." actionLabel="New task" onAction={() => navRouter.push("/m/tasks/new" as any)} />}
          />
          <CollapsingHeader controller={ch} style={{ paddingHorizontal: spacing.lg }}>{header}</CollapsingHeader>
        </View>
      )}
      {picked && !isKanban ? (
        <View style={styles.bulkBar}>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancel selection" onPress={() => setPicked(null)} hitSlop={8} style={styles.bulkX}>
            <Feather name="x" size={18} color={palette.white} />
          </Pressable>
          <Text style={{ color: palette.white, fontWeight: fontWeight.bold, flex: 1 }}>{picked.size ? `${picked.size} selected` : "Tap tasks"}</Text>
          <BulkBtn icon="check" label="Done" disabled={bulkBusy || !picked.size} onPress={() => bulk("status", "completed", "Completed")} />
          <BulkBtn icon="user" label="Assign" disabled={bulkBusy || !picked.size} onPress={() => setAssignOpen(true)} />
          <BulkBtn icon="clock" label="Tomorrow" disabled={bulkBusy || !picked.size} onPress={() => bulk("reschedule", snoozeTo(), "Moved to tomorrow:")} />
        </View>
      ) : (
        <FAB label="New task" onPress={() => router.push("/m/tasks/new" as any)} />
      )}
      <ChangeRmSheet visible={assignOpen} onClose={() => setAssignOpen(false)} title={`Assign ${picked?.size ?? 0} tasks to`} onPick={(uid) => bulk("assign", uid, "Reassigned")} />
      <UndoToastHost />
      <TaskFilters visible={sheetOpen} onClose={() => setSheetOpen(false)} value={filters} onApply={setFilters} rmOptions={rmOptions} />
    </View>
  );
}

/** "Ravi +2" — the assignee and how many collaborators work on it with them (CRM 0301). */
function BulkBtn({ icon, label, onPress, disabled }: { icon: React.ComponentProps<typeof Feather>["name"]; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={[styles.bulkBtn, disabled && { opacity: 0.5 }]}>
      <Feather name={icon} size={16} color={palette.white} />
      <Text variant="caption" style={{ color: palette.white, fontWeight: fontWeight.semibold }}>{label}</Text>
    </Pressable>
  );
}

function withWorkers(t: Task): string | null {
  const n = collaboratorsOf(t).filter((id) => id !== t.assigneeId).length;
  return t.assignee ? `${t.assignee}${n ? ` +${n}` : ""}` : n ? `+${n}` : null;
}

/** A count the server did not send is unknown ("—"), not zero. */
function num(v: unknown): number | null {
  return v == null || !Number.isFinite(Number(v)) ? null : Number(v);
}
function toneColor(t: string): string {
  return t === "success" ? palette.success : t === "warning" ? palette.warning : t === "danger" ? palette.danger : t === "violet" ? palette.violet : t === "info" ? palette.info : palette.muted;
}

const styles = StyleSheet.create({
  bulkBar: { position: "absolute", left: spacing.lg, right: spacing.lg, bottom: spacing.lg, flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: palette.ink, borderRadius: radius.lg, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, shadowColor: palette.shadow, shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  bulkX: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  bulkBtn: { alignItems: "center", justifyContent: "center", minWidth: 56, minHeight: 44, gap: 2, borderRadius: radius.md, paddingHorizontal: 6 },
  controls: { paddingTop: spacing.sm, paddingBottom: spacing.sm, gap: spacing.sm },
  toolbarRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  filterBtn: { flexDirection: "row", alignItems: "center", gap: spacing.xs, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.line, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
});
