/**
 * Opportunities — every opportunity the viewer can see (the CRM's module at
 * /dashboard/opportunities): the headline figures, then the list or the
 * board, filtered by follow-up and status. Access follows the client. Tap a
 * row or card for its journey; "New opportunity" picks the client first.
 *
 * Kanban is the web's board by journey step: the five people steps, one
 * "Processing" column for the product branch, Later, and Won / Lost under
 * their filters (insurance journeys add Documents, Quotation and Policy
 * issued — closing). Read-only, as on the web — each step asks for its own
 * details on the opportunity, which a drag cannot. The server returns at most
 * 500 rows to either view.
 */

import React, { useEffect, useMemo, useState } from "react";
import { View, Pressable, ScrollView, StyleSheet } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { FlashList } from "@shopify/flash-list";
import { Feather } from "@expo/vector-icons";
import { toneColors, type Tone } from "../../../../src/theme";
import { Card } from "../../../../src/components/ui/Card";
import { Text } from "../../../../src/components/ui/Text";
import { StatusPill } from "../../../../src/components/ui/StatusPill";
import { Skeleton } from "../../../../src/components/ui/Skeleton";
import { ScreenHeader } from "../../../../src/components/ui/ScreenHeader";
import { SearchBar } from "../../../../src/components/ui/SearchBar";
import { BottomSheet } from "../../../../src/components/ui/BottomSheet";
import { FAB } from "../../../../src/components/ui/FAB";
import { ErrorState, EmptyState, SearchEmptyState } from "../../../../src/components/states";
import { LayoutSwitch, type Layout } from "../../../../src/components/ui/LayoutSwitch";
import { KanbanBoard, type KanbanColumn } from "../../../../src/components/domain/KanbanBoard";
import { oppBoardColumns, followUpChip, daysInStep, MULTI_STEP_COLUMNS, type FollowUpChip } from "../../../../src/features/opportunities/board";
import { useSearch } from "../../../../src/features/search/api";
import { useOpportunityBoard, useClientOpportunities, assigneeList, istDay, istDayOf, BOARD_COLUMNS, type BoardRow, type BoardFilters } from "../../../../src/features/opportunities/api";
import { NewOpportunitySheet } from "../../../../src/features/opportunities/ClientOpportunities";
import { inr, fmtDate } from "../../../../src/lib/format";
import { clientPickerLine } from "../../../../src/features/investors/picker";
import { spacing, palette, radius, fontWeight } from "../../../../src/theme/tokens";

const FILTERS: Array<{ key: string; label: string; f: BoardFilters }> = [
  { key: "open", label: "Open", f: {} },
  { key: "overdue", label: "Overdue", f: { fu: "overdue" } },
  { key: "today", label: "Due today", f: { fu: "today" } },
  { key: "none", label: "No follow-up", f: { fu: "none" } },
  { key: "later", label: "Later", f: { stage: "later" } },
  { key: "mine", label: "Mine", f: { mine: true } },
  { key: "won", label: "Won", f: { status: "won" } },
  { key: "lost", label: "Lost", f: { status: "lost" } },
];

export default function OpportunitiesList() {
  const router = useRouter();
  const [filter, setFilter] = useState("open");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [picking, setPicking] = useState(false);
  // Home's + "New opportunity" lands here with ?new=1 — straight to picking the client.
  const newParam = useLocalSearchParams<{ new?: string }>().new;
  const [clientId, setClientId] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout>("list");
  useEffect(() => { const t = setTimeout(() => setQ(search), 300); return () => clearTimeout(t); }, [search]);

  const active = FILTERS.find((x) => x.key === filter)!;
  const { data, isLoading, isError, error, refetch, isRefetching } = useOpportunityBoard({ ...active.f, q });
  useEffect(() => { if (newParam === "1" && data?.canWork) setPicking(true); }, [newParam, data?.canWork]);
  // The board's list endpoint ships with this app version; an older CRM server
  // answers 404. Each client's own Opportunities section works either way.
  const notOnServer = (error as any)?.status === 404;
  const rows = data?.rows ?? [];
  const k = data?.kpis;
  const today = istDay();
  const columns: KanbanColumn[] = useMemo(
    () => oppBoardColumns(active.f.status, rows).map((c) => ({ ...c, color: columnColor(c.key) })),
    [active.f.status, rows],
  );
  const openRow = (r: BoardRow) => router.push(`/m/opportunities/${r.id}?name=${encodeURIComponent(r.investorName ?? "")}` as any);

  const header = (
    <View>
      {k ? (
        <View style={styles.ribbon}>
          <Metric label="Open" icon="briefcase" tone="brand" value={fig(k.open)} sub={k.openValue ? inr(k.openValue) : undefined} />
          <Metric label="Overdue" icon="alert-circle" tone="danger" value={fig(k.overdue)} alarm={(k.overdue ?? 0) > 0} />
          <Metric label="Today" icon="clock" tone="warning" value={fig(k.dueToday)} />
          <Metric label="Later" icon="pause-circle" tone="violet" value={fig(k.later)} />
          <Metric label="Won" icon="award" tone="success" value={fig(k.wonThisMonth)} />
        </View>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
        <View style={{ flex: 1 }}><SearchBar value={search} onChangeText={setSearch} placeholder="Search client or product…" /></View>
        <LayoutSwitch compact value={layout} onChange={setLayout} />
      </View>
      <View style={styles.toolbar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={styles.chips}>
          {FILTERS.map((x) => (
            <Pressable key={x.key} onPress={() => setFilter(x.key)} style={[styles.chip, filter === x.key && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: filter === x.key }}>
              <Text variant="caption" style={{ color: filter === x.key ? palette.white : palette.muted, fontWeight: fontWeight.semibold }}>{x.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title="Opportunities" />
      {isError && !data ? (
        <ErrorState
          message={notOnServer ? "The Opportunities board needs the latest CRM server update. Until then, open a client to see and work their opportunities." : (error as any)?.message}
          onRetry={refetch}
        />
      ) : isLoading && !data ? (
        <View style={{ padding: spacing.lg }}><Skeleton width="100%" height={72} /><Skeleton width="100%" height={72} style={{ marginTop: spacing.sm }} /></View>
      ) : layout === "kanban" ? (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.lg }}>{header}</View>
          <KanbanBoard<BoardRow>
            columns={columns}
            items={rows}
            columnOf={(r) => r.column}
            keyOf={(r) => r.id}
            onOpen={openRow}
            emptyText="Nothing here"
            renderCard={(r) => <BoardCard r={r} today={today} />}
          />
        </View>
      ) : (
        <FlashList
          data={rows}
          keyExtractor={(r) => r.id}
          ListHeaderComponent={header}
          contentContainerStyle={{ padding: spacing.lg, paddingBottom: 120 }}
          onRefresh={refetch}
          refreshing={isRefetching}
          ListEmptyComponent={q ? <SearchEmptyState query={q} /> : <EmptyState icon="briefcase" title="No opportunities here" actionLabel={data?.canWork ? "New opportunity" : undefined} onAction={data?.canWork ? () => setPicking(true) : undefined} />}
          renderItem={({ item }) => <Row r={item} onPress={() => openRow(item)} />}
        />
      )}
      {data?.canWork ? <FAB icon="plus" label="New opportunity" onPress={() => setPicking(true)} /> : null}
      <ClientPicker visible={picking} onClose={() => setPicking(false)} onPick={(id) => { setPicking(false); setClientId(id); }} />
      {clientId ? <NewForClient investorId={clientId} onClose={() => setClientId(null)} onCreated={(id) => router.push(`/m/opportunities/${id}` as any)} /> : null}
    </View>
  );
}

function Row({ r, onPress }: { r: BoardRow; onPress: () => void }) {
  const today = istDay();
  const due = istDayOf(r.followUpAt);
  const col = BOARD_COLUMNS.find((c) => c.key === r.column)?.label ?? r.stageName;
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      <Card style={{ marginBottom: spacing.sm }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
          <Text variant="body" style={{ flex: 1, fontWeight: fontWeight.semibold }} numberOfLines={1}>{r.investorName}</Text>
          {r.status === "won" ? <StatusPill label="Won" tone="success" size="sm" />
            : r.status === "lost" ? <StatusPill label="Lost" tone="danger" size="sm" />
            : <StatusPill label={r.later ? "Later" : col} tone={r.later ? "neutral" : r.delayed ? "danger" : "info"} size="sm" dot={false} />}
        </View>
        <Text variant="caption" tone="muted" numberOfLines={1} style={{ marginTop: 2 }}>
          {r.productLabel}{r.status === "open" && !r.later && MULTI_STEP_COLUMNS.has(r.column) ? ` · ${r.stageName}` : ""}{r.expectedValue ? ` · ${inr(r.expectedValue)}` : ""}
        </Text>
        <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: spacing.xs }}>
          <Text variant="caption" style={{ color: r.status !== "open" ? palette.muted : r.later ? palette.muted : !due ? palette.warning : due < today ? palette.danger : due === today ? palette.warning : palette.muted }}>
            {r.status === "won" ? (r.closedAt ? `Won ${fmtDate(r.closedAt)}` : "Won") : r.status === "lost" ? (r.lostReason ?? "Lost") : r.later ? (r.later.revisitOn ? `Revisit ${fmtDate(r.later.revisitOn)}` : "Later") : due ? `Follow up ${fmtDate(due)}` : "No follow-up set"}
          </Text>
          {r.ownerName ? <Text variant="caption" tone="faint" numberOfLines={1}>{r.ownerName}</Text> : null}
        </View>
      </Card>
    </Pressable>
  );
}

/** One card on the board (web OpportunityBoard): client, product and amount,
 *  the step inside a multi-step column, the revisit date of a parked one, then
 *  the follow-up, the days in this step and the owner. */
function BoardCard({ r, today }: { r: BoardRow; today: string }) {
  const fu = followUpChip(r, istDayOf(r.followUpAt), today);
  const days = r.status === "open" ? daysInStep(r.stageEnteredAt) : null;
  const value = r.expectedValue != null ? `${inr(r.expectedValue)}${r.investmentMode === "sip" ? "/mo" : ""}` : null;
  return (
    <View style={{ gap: 3 }}>
      <Text variant="label" style={{ fontWeight: fontWeight.semibold, color: palette.ink }} numberOfLines={1}>{r.investorName}</Text>
      <View style={{ flexDirection: "row", gap: spacing.sm }}>
        <Text variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>{r.productLabel}</Text>
        {value ? <Text variant="caption" style={{ color: palette.ink, fontWeight: fontWeight.semibold }} numberOfLines={1}>{value}</Text> : null}
      </View>
      {r.status === "open" && !r.later && MULTI_STEP_COLUMNS.has(r.column) ? <Text variant="caption" tone="muted" numberOfLines={1}>{r.stageName}</Text> : null}
      {r.later ? (
        <Text variant="caption" tone="muted" numberOfLines={1}>{[r.later.revisitOn ? `Back ${fmtDate(r.later.revisitOn)}` : null, r.later.reason].filter(Boolean).join(" · ") || "Later"}</Text>
      ) : null}
      {r.status === "lost" && r.lostReason ? <Text variant="caption" tone="muted" numberOfLines={1}>{r.lostReason}</Text> : null}
      <View style={styles.cardFoot}>
        {fu ? <FollowUpPill fu={fu} /> : null}
        {days ? (
          <View style={styles.days}>
            <Feather name="clock" size={11} color={r.delayed ? palette.warning : palette.faint} />
            <Text variant="caption" style={{ color: r.delayed ? palette.warning : palette.muted }}>{days}</Text>
          </View>
        ) : null}
        {r.ownerName ? <Text variant="caption" tone="faint" numberOfLines={1} style={{ flex: 1, textAlign: "right" }}>{r.ownerName}</Text> : null}
      </View>
    </View>
  );
}

function FollowUpPill({ fu }: { fu: FollowUpChip }) {
  const fg = fu.tone === "danger" ? palette.danger : fu.tone === "warning" ? palette.warning : palette.muted;
  const bg = fu.tone === "danger" ? palette.dangerBg : fu.tone === "warning" ? palette.warningBg : palette.surfaceSunken;
  return (
    <View style={[styles.fuPill, { backgroundColor: bg }]}>
      <Feather name="calendar" size={11} color={fg} />
      <Text variant="caption" style={{ color: fg, fontWeight: fontWeight.semibold }} numberOfLines={1}>{fu.label}</Text>
    </View>
  );
}

/** A column's dot: the people steps in one hue, the back office in another. */
function columnColor(key: string): string {
  if (key === "won") return palette.success;
  if (key === "lost") return palette.danger;
  if (key === "later") return palette.muted;
  if (key === "processing" || key === "ins_closing") return palette.violet;
  return palette.info;
}

function ClientPicker({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (id: string) => void }) {
  const [q, setQ] = useState("");
  const search = useSearch(q);
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Which client?">
      <SearchBar value={q} onChangeText={setQ} placeholder="Search a client by name, PAN, mobile…" />
      <ScrollView style={{ maxHeight: 360, marginTop: spacing.sm }} keyboardShouldPersistTaps="handled">
        {(search.data?.investors ?? []).map((i) => (
          <Pressable key={i.id} style={styles.pick} onPress={() => { setQ(""); onPick(i.id); }} accessibilityRole="button">
            <Text variant="body" numberOfLines={1}>{i.name}</Text>
            <Text variant="caption" tone="muted" numberOfLines={1}>{clientPickerLine(i as any)}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </BottomSheet>
  );
}

/** The client's assignees come with their opportunities (GET …/opportunities). */
function NewForClient({ investorId, onClose, onCreated }: { investorId: string; onClose: () => void; onCreated: (id: string) => void }) {
  const q = useClientOpportunities(investorId);
  const open = (q.data?.items ?? []).filter((o) => o.status === "open").map((o) => o.product);
  return <NewOpportunitySheet investorId={investorId} visible onClose={onClose} assignees={assigneeList(q.data?.assignees)} me={q.data?.me} onCreated={onCreated} openProducts={open} />;
}

/** A count as the ribbon shows it; a figure the server did not send is "—", not 0. */
const fig = (n: number | null | undefined) => (n == null ? "—" : String(n));

function Metric({ label, value, sub, alarm, icon, tone }: { label: string; value: string; sub?: string; alarm?: boolean; icon: React.ComponentProps<typeof Feather>["name"]; tone: Tone }) {
  const tc = toneColors(tone);
  return (
    <View style={{ flex: 1, alignItems: "center", gap: 2 }}>
      <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: tc.bg, alignItems: "center", justifyContent: "center", marginBottom: 2 }}><Feather name={icon} size={13} color={tc.fg} /></View>
      <Text style={{ fontSize: 17, fontWeight: fontWeight.bold, color: alarm ? palette.danger : value === "0" || value === "—" ? palette.faint : palette.ink }}>{value}</Text>
      <Text variant="caption" tone="muted" numberOfLines={1}>{label}</Text>
      {sub ? <Text variant="caption" tone="faint" numberOfLines={1}>{sub}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  ribbon: { flexDirection: "row", alignItems: "flex-start", backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.line, borderRadius: radius.md, paddingVertical: spacing.md, marginBottom: spacing.md },
  toolbar: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.md },
  chips: { gap: spacing.sm, paddingRight: spacing.xs },
  cardFoot: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.sm, marginTop: 4 },
  days: { flexDirection: "row", alignItems: "center", gap: 3 },
  fuPill: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.pill },
  chip: { paddingHorizontal: spacing.lg, minHeight: 36, justifyContent: "center", borderRadius: radius.pill, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.line },
  chipOn: { backgroundColor: palette.brand, borderColor: palette.brand },
  pick: { paddingVertical: spacing.md, minHeight: 48, justifyContent: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.lineSoft },
});
