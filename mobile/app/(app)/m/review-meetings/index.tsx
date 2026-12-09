/**
 * Review Meetings — web parity. Count chips (All / Upcoming / Overdue /
 * Completed / Cancelled — counted over the rows loaded, so a chip's number is
 * the rows it shows), search + a full filter/sort sheet (category / status /
 * mode / type / RM / date range / sort), the meeting card, and a FAB that
 * opens the schedule form. In the list the header slides away as you scroll
 * down and back as you scroll up (the Clients / Tasks lists' header). Tap →
 * detail; long-press → edit / cancel. A List / Kanban switch opens the web's
 * status board: every status keeps its column (older meetings still carry
 * Confirmed, No-show…), but a card moves only to Scheduled, Completed or
 * Cancelled — the statuses a person can pick (CRM 2026-12-02). A move is made
 * at once and the toast offers Undo (the status back) for ~5 s.
 */

import { router as navRouter } from "expo-router";
import React, { useState, useEffect, useMemo } from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { ScreenHeader } from "../../../../src/components/ui/ScreenHeader";
import { SearchBar } from "../../../../src/components/ui/SearchBar";
import { Card } from "../../../../src/components/ui/Card";
import { Text } from "../../../../src/components/ui/Text";
import { Button } from "../../../../src/components/ui/Button";
import { BottomSheet } from "../../../../src/components/ui/BottomSheet";
import { StatusPill } from "../../../../src/components/ui/StatusPill";
import { FAB } from "../../../../src/components/ui/FAB";
import { SkeletonList } from "../../../../src/components/ui/Skeleton";
import { EmptyState, SearchEmptyState, ErrorState } from "../../../../src/components/states";
import { MeetingFilters, EMPTY_MEETING_FILTERS, countMeetingFilters, type UiMeetingFilters } from "../../../../src/features/meetings/MeetingFilters";
import { useMeetings, useCancelMeetingById, canCancelMeeting, MEETING_STATUSES, OUTCOME_TONE, type Meeting } from "../../../../src/features/meetings/api";
import { MEETING_STATUS_CHOICES, MEETING_STATUS_LABEL } from "../../../../src/features/meetings/status-choices";
import { MEETING_BUCKETS, MEETING_BUCKET_LABEL, inMeetingBucket, isOverdueMeeting, meetingBucketCounts, type MeetingBucket } from "../../../../src/features/meetings/list-buckets";
import { useMe, hasCap } from "../../../../src/api/me";
import { useTeam } from "../../../../src/features/team/api";
import { meetingStatusBadge } from "../../../../src/lib/status";
import { titleCase, parseDate, IST } from "../../../../src/lib/format";
import { confirmDelete } from "../../../../src/lib/confirm";
import { palette, radius, spacing, fontWeight } from "../../../../src/theme/tokens";
import { KanbanBoard, type KanbanMoveOutcome } from "../../../../src/components/domain/KanbanBoard";
import { UndoToastHost } from "../../../../src/features/lists/UndoToastHost";
import { CountChip, CountChipRow } from "../../../../src/features/lists/CountChips";
import { CollapsingHeader, useCollapsingHeader } from "../../../../src/features/lists/CollapsingHeader";
import { LayoutSwitch } from "../../../../src/components/ui/LayoutSwitch";
import { api } from "../../../../src/api/client";
import { toast } from "../../../../src/lib/toast";
import { toneColors } from "../../../../src/theme";
import { useQueryClient } from "@tanstack/react-query";

function useDebounced<T>(value: T, delay = 350): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), delay); return () => clearTimeout(t); }, [value, delay]);
  return v;
}

/** A meeting's time → "3 Jul · 11:00 am", India time. */
function fmtMeetingWhen(iso?: string | null): string {
  const d = parseDate(iso);
  if (!d) return "—";
  const date = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: IST });
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: IST });
  return `${date} · ${time}`;
}

const isOverdue = (m: Meeting) => isOverdueMeeting(m);
const statusLabel = (s?: string | null) => MEETING_STATUS_LABEL[s ?? ""] ?? meetingStatusBadge(s).label;
/** The statuses a card may be moved to on the board. */
const DROP_TARGETS = new Set<string>(MEETING_STATUS_CHOICES);
/** The API returns at most this many rows. */
const LIST_CAP = 500;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Day, month and time in India, for the date block. */
function dateParts(iso?: string | null): { day: string; mon: string; time: string; today: boolean } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  const ist = new Date(d.getTime() + 330 * 60_000);
  const nowIst = new Date(Date.now() + 330 * 60_000);
  const h = ist.getUTCHours(), m = ist.getUTCMinutes();
  return {
    day: String(ist.getUTCDate()),
    mon: MONTHS[ist.getUTCMonth()] + (ist.getUTCFullYear() !== nowIst.getUTCFullYear() ? ` '${String(ist.getUTCFullYear()).slice(2)}` : ""),
    time: `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`,
    today: ist.toISOString().slice(0, 10) === nowIst.toISOString().slice(0, 10),
  };
}
const MODE_ICON: Record<string, React.ComponentProps<typeof Feather>["name"]> = { online: "video", video: "video", phone: "phone", call: "phone", in_person: "map-pin", offline: "map-pin", office: "home", home_visit: "map-pin" };

function MeetingCard({ meeting, onPress, onLong }: { meeting: Meeting; onPress: () => void; onLong: () => void }) {
  const st = meetingStatusBadge(meeting.status);
  const overdue = isOverdue(meeting);
  const who = meeting.subject_name ?? meeting.investor_name ?? meeting.lead_name;
  const what = meeting.subject || titleCase(meeting.meeting_type) || "Meeting";
  const dp = dateParts(meeting.meeting_date);
  const done = meeting.status === "completed";
  const block = toneColors(overdue ? "danger" : done ? "success" : dp?.today ? "brand" : "info");
  const mode = meeting.meeting_mode ? String(meeting.meeting_mode).toLowerCase() : "";
  return (
    <Card onPress={onPress} onLongPress={onLong} style={{ marginBottom: spacing.md }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
        <View style={[styles.dateBlock, { backgroundColor: block.bg }]}>
          {dp ? (
            <>
              <Text style={{ color: block.fg, fontSize: 18, lineHeight: 21, fontWeight: fontWeight.bold }}>{dp.day}</Text>
              <Text style={{ color: block.fg, fontSize: 11, fontWeight: fontWeight.semibold, textTransform: "uppercase" }}>{dp.today ? "Today" : dp.mon}</Text>
            </>
          ) : <Feather name="calendar" size={18} color={block.fg} />}
        </View>
        <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
          <Text variant="subtitle" numberOfLines={1}>{who ?? what}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            {mode ? <Feather name={MODE_ICON[mode] ?? "map-pin"} size={12} color={overdue ? palette.danger : palette.muted} /> : null}
            <Text variant="caption" tone={overdue ? "danger" : "muted"} numberOfLines={1} style={{ flex: 1 }}>
              {[who ? what : null, dp?.time ?? (meeting.meeting_date ? fmtMeetingWhen(meeting.meeting_date) : null), meeting.meeting_mode ? titleCase(meeting.meeting_mode) : null].filter(Boolean).join(" · ")}
              {meeting.lead_id ? " · Lead" : ""}
            </Text>
          </View>
          <View style={{ flexDirection: "row", gap: spacing.sm, flexWrap: "wrap", alignItems: "center", marginTop: 2 }}>
            {overdue ? <StatusPill label="Overdue" tone="danger" size="sm" /> : <StatusPill label={statusLabel(meeting.status)} tone={st.tone} size="sm" />}
            {meeting.outcome ? <StatusPill label={titleCase(meeting.outcome)} tone={OUTCOME_TONE[meeting.outcome] ?? "neutral"} size="sm" dot={false} /> : null}
            {meeting.rm_name ? <Text variant="caption" tone="faint" numberOfLines={1}>RM {meeting.rm_name}</Text> : null}
          </View>
        </View>
      </View>
    </Card>
  );
}

export default function MeetingsList({ embedded = false }: { embedded?: boolean }) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [bucket, setBucket] = useState<MeetingBucket | "">("");
  const [filters, setFilters] = useState<UiMeetingFilters>({ ...EMPTY_MEETING_FILTERS });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [rowAction, setRowAction] = useState<Meeting | null>(null);
  const [layout, setLayout] = useState<"list" | "kanban">("list");
  const isKanban = layout === "kanban";
  const qc = useQueryClient();
  const debounced = useDebounced(search);
  const cancel = useCancelMeetingById();
  const rmOptions = useTeam().data?.rows ?? [];
  const { data: me } = useMe();
  const manageAll = hasCap(me?.capabilities, "review_meeting.manage.all");

  const ch = useCollapsingHeader();
  const apiFilters = useMemo(() => ({
    q: debounced,
    category: filters.category.join(","),
    status: filters.status.join(","),
    mode: filters.mode.join(","),
    type: filters.type.join(","),
    rm: filters.rm.join(","),
    meeting_from: filters.meeting_from,
    meeting_to: filters.meeting_to,
    sort: filters.sort,
  }), [debounced, filters]);

  const { data, isLoading, isError, error, refetch, isRefetching, dataUpdatedAt } = useMeetings(apiFilters);
  const loaded = useMemo(() => data?.meetings ?? [], [data]);
  // Counted once per load, so a chip and the rows it shows agree.
  const counts = useMemo(() => (data ? meetingBucketCounts(loaded) : null), [data, loaded, dataUpdatedAt]);
  // The chips narrow the list; the board shows every status.
  const meetings = useMemo(() => (isKanban ? loaded : inMeetingBucket(loaded, bucket)), [loaded, bucket, isKanban, dataUpdatedAt]);
  const capped = loaded.length >= LIST_CAP;
  const activeCount = countMeetingFilters(filters);

  const open = (id: string) => router.push(`/m/review-meetings/${id}`);
  const refreshMeeting = (id: string) => Promise.all([qc.invalidateQueries({ queryKey: ["meetings"] }), qc.invalidateQueries({ queryKey: ["meeting", id] })]);
  const moveMeeting = async (m: Meeting, to: string): Promise<KanbanMoveOutcome | undefined> => {
    const from = m.status ?? "scheduled";
    try {
      await api.patch(`/api/review-meetings/${m.id}`, { status: to });
      // Undo puts the status back through the same PATCH.
      return {
        message: `Moved to ${statusLabel(to)}`,
        undo: from !== to
          ? async () => {
              try { await api.patch(`/api/review-meetings/${m.id}`, { status: from }); }
              catch (e: any) { toast.error(e?.message ?? "Couldn't undo"); }
              finally { await refreshMeeting(m.id); }
            }
          : undefined,
      };
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't move the meeting");
      return undefined;
    } finally {
      // Awaited, so the board keeps the card where it was dropped until the fresh list lands.
      await refreshMeeting(m.id);
    }
  };
  const doCancel = (m: Meeting) => {
    setRowAction(null);
    // The id travels with the call: the sheet (and rowAction) is gone by the time this confirms.
    confirmDelete({ title: "Cancel this meeting?", message: "It's marked cancelled and the reminder is cleared.", confirmLabel: "Cancel meeting" },
      () => cancel.mutate(m.id, { onSuccess: () => toast.success("Meeting cancelled") }));
  };

  const header = (
    <View style={styles.controls}>
      {/* The board's columns carry the counts there, so the chips show in the list only. */}
      {!isKanban ? (
        <CountChipRow>
          <CountChip label="All" value={counts ? loaded.length : null} selected={bucket === ""} clearable={false} onPress={() => setBucket("")} />
          {MEETING_BUCKETS.map((b) => (
            <CountChip key={b} label={MEETING_BUCKET_LABEL[b]} value={counts ? counts[b] : null} tone={b === "overdue" ? "danger" : "default"}
              selected={bucket === b} onPress={() => setBucket(bucket === b ? "" : b)} />
          ))}
        </CountChipRow>
      ) : null}
      <SearchBar value={search} onChangeText={setSearch} placeholder="Search client, lead, RM, notes…" />
      <View style={styles.toolbarRow}>
        <Pressable style={styles.filterBtn} onPress={() => setSheetOpen(true)}>
          <Feather name="sliders" size={15} color={activeCount ? palette.brand : palette.ink} />
          <Text style={{ fontWeight: fontWeight.medium, color: activeCount ? palette.brand : palette.ink }}>Filter & sort{activeCount ? ` · ${activeCount}` : ""}</Text>
        </Pressable>
        {activeCount > 0 ? <Pressable onPress={() => setFilters({ ...EMPTY_MEETING_FILTERS })} hitSlop={8}><Text variant="caption" style={{ color: palette.danger }}>Clear</Text></Pressable> : null}
        <LayoutSwitch value={layout} onChange={setLayout} />
      </View>
      {capped ? <Text variant="caption" tone="muted">Showing the first {LIST_CAP} — narrow the filters to see the rest.</Text> : null}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      {!embedded ? <ScreenHeader title="Review Meetings" subtitle={isLoading ? undefined : `${meetings.length} meeting${meetings.length === 1 ? "" : "s"}`} /> : null}
      {isLoading ? (
        <>
          <View style={{ paddingHorizontal: spacing.lg }}>{header}</View>
          <SkeletonList count={6} />
        </>
      ) : isError && !data ? (
        <>
          <View style={{ paddingHorizontal: spacing.lg }}>{header}</View>
          <ErrorState message={(error as any)?.message} onRetry={() => refetch()} />
        </>
      ) : isKanban ? (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: spacing.lg }}>{header}</View>
          <KanbanBoard<Meeting>
            columns={MEETING_STATUSES.map((k) => {
              const b = meetingStatusBadge(k);
              return { key: k, label: statusLabel(k), color: toneColors(b.tone as any).fg, noDrop: !DROP_TARGETS.has(k) };
            })}
            items={meetings}
            // A status the board has no column for sits under Scheduled rather than vanishing.
            columnOf={(m) => (m.status && MEETING_STATUSES.includes(m.status) ? m.status : "scheduled")}
            keyOf={(m) => m.id}
            onOpen={(m) => open(m.id)}
            onMove={moveMeeting}
            renderCard={(m) => {
              const who = m.subject_name ?? m.investor_name ?? m.lead_name;
              return (
                <View style={{ gap: 2 }}>
                  <Text variant="caption" style={{ fontWeight: fontWeight.semibold }} numberOfLines={2}>{m.subject || titleCase(m.meeting_type) || "Meeting"}</Text>
                  {who ? <Text variant="caption" tone="muted" numberOfLines={1}>{who}{m.lead_id ? " · Lead" : ""}</Text> : null}
                  <Text variant="caption" tone={isOverdue(m) ? "danger" : "muted"} numberOfLines={1}>{fmtMeetingWhen(m.meeting_date)}{m.meeting_mode ? ` · ${titleCase(m.meeting_mode)}` : ""}</Text>
                  {m.rm_name ? <Text variant="caption" tone="faint" numberOfLines={1}>RM: {m.rm_name}</Text> : null}
                </View>
              );
            }}
          />
        </View>
      ) : (
        // The header floats over the list and slides away on scroll down.
        <View style={{ flex: 1, overflow: "hidden" }}>
          <FlashList
            data={meetings}
            keyExtractor={(m) => m.id}
            renderItem={({ item }) => <MeetingCard meeting={item} onPress={() => open(item.id)} onLong={() => setRowAction(item)} />}
            {...ch.listProps}
            ListHeaderComponent={ch.spacer}
            contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 96 }}
            refreshing={isRefetching}
            onRefresh={() => refetch()}
            ListEmptyComponent={debounced || activeCount ? <SearchEmptyState query={debounced || "these filters"} />
              : bucket ? <EmptyState icon="calendar" title={`No ${MEETING_BUCKET_LABEL[bucket].toLowerCase()} meetings`} actionLabel="Schedule a meeting" onAction={() => navRouter.push("/m/review-meetings/new" as any)} />
              : <EmptyState icon="calendar" title="No meetings" message="Scheduled client reviews will appear here." actionLabel="Schedule a meeting" onAction={() => navRouter.push("/m/review-meetings/new" as any)} />}
          />
          <CollapsingHeader controller={ch} style={{ paddingHorizontal: spacing.lg }}>{header}</CollapsingHeader>
        </View>
      )}
      <FAB icon="plus" label="Schedule meeting" onPress={() => router.push("/m/review-meetings/new" as any)} />
      <UndoToastHost />

      <MeetingFilters visible={sheetOpen} onClose={() => setSheetOpen(false)} value={filters} onApply={setFilters} rmOptions={rmOptions} />

      <BottomSheet visible={!!rowAction} onClose={() => setRowAction(null)} title={rowAction?.subject ?? "Meeting"}>
        <Button label="Open & edit meeting" variant="secondary" full icon={<Feather name="edit-2" size={15} color={palette.ink} />} onPress={() => { const id = rowAction?.id; setRowAction(null); if (id) open(id); }} style={{ marginBottom: spacing.sm }} />
        {rowAction && rowAction.status !== "cancelled" && rowAction.status !== "completed" && canCancelMeeting(rowAction, me?.user?.id, manageAll) ? (
          <Button label="Cancel meeting" variant="danger" full loading={cancel.isPending} icon={<Feather name="x-circle" size={15} color={palette.white} />} onPress={() => rowAction && doCancel(rowAction)} />
        ) : null}
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  controls: { paddingTop: spacing.sm, paddingBottom: spacing.sm, gap: spacing.sm },
  toolbarRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  filterBtn: { flexDirection: "row", alignItems: "center", gap: spacing.xs, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.line, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  icon: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: palette.brandLight, alignItems: "center", justifyContent: "center" },
  dateBlock: { width: 50, height: 54, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
});
