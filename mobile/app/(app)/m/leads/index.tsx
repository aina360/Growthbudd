/**
 * Leads / Pipeline — web parity. List or Board (kanban by the CRM's seven
 * columns, LEAD_PIPELINE: New → Contacted → Meeting Scheduled → Meeting Done →
 * Proposal Sent → Won / Lost). Search + a full filter/sort sheet (stage /
 * source / owner / quick filters / date + score/recency sort).
 *
 * The List pages through every lead the filters match (50 at a time, as you
 * scroll), so the count in the header is the list's own. Each row is two
 * lines — swipe right to call, left for WhatsApp / follow up; tap opens the
 * lead, long-press raises Edit / Delete. The switch, search and filters slide
 * away as you scroll down and come back as you scroll up.
 *
 * The Board loads one capped read (the server's 400); past that it says how
 * many it shows, and filters narrow it.
 */

import { router as navRouter } from "expo-router";
import React, { useState, useEffect, useMemo, useCallback } from "react";
import { View, ScrollView, Pressable, StyleSheet } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { ScreenHeader } from "../../../../src/components/ui/ScreenHeader";
import { SearchBar } from "../../../../src/components/ui/SearchBar";
import { Segmented } from "../../../../src/components/ui/Segmented";
import { FAB } from "../../../../src/components/ui/FAB";
import { Text } from "../../../../src/components/ui/Text";
import { Button } from "../../../../src/components/ui/Button";
import { BottomSheet } from "../../../../src/components/ui/BottomSheet";
import { SkeletonList } from "../../../../src/components/ui/Skeleton";
import { EmptyState, SearchEmptyState, ErrorState } from "../../../../src/components/states";
import { LeadCard } from "../../../../src/components/domain/LeadCard";
import { SwipeableLeadRow } from "../../../../src/features/leads/SwipeableLeadRow";
import { LeadFilters, EMPTY_LEAD_FILTERS, countLeadFilters, type UiLeadFilters } from "../../../../src/features/leads/LeadFilters";
import { useLeads, useLeadsPaged, flattenLeads, useDeleteLead, filterLeads, groupByStage, stageFilterValues, type Lead } from "../../../../src/features/leads/api";
import { useTeam } from "../../../../src/features/team/api";
import { CollapsingHeader, useCollapsingHeader } from "../../../../src/features/lists/CollapsingHeader";
import { confirmDelete } from "../../../../src/lib/confirm";
import { palette, radius, spacing, fontWeight } from "../../../../src/theme/tokens";

function useDebounced<T>(value: T, delay = 350): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), delay); return () => clearTimeout(t); }, [value, delay]);
  return v;
}

export default function LeadsList() {
  const router = useRouter();
  const [view, setView] = useState<"list" | "board">("list");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<UiLeadFilters>({ ...EMPTY_LEAD_FILTERS });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [rowAction, setRowAction] = useState<Lead | null>(null);
  const debounced = useDebounced(search);
  const del = useDeleteLead();
  const rmOptions = useTeam().data?.rows ?? [];

  const apiFilters = useMemo(() => ({
    q: debounced,
    stage: stageFilterValues(filters.stage).join(","), source: filters.source.flatMap((v: string) => (v === "referral" ? ["referral", "existing_client"] : [v])).join(","), owner: filters.owner.join(","),
    created_from: filters.created_from, created_to: filters.created_to, sort: filters.sort, dir: filters.dir,
    ...Object.fromEntries(filters.quick.map((k) => [k, "1"])),
  }), [debounced, filters]);

  const isBoard = view === "board";
  const paged = useLeadsPaged(apiFilters, { enabled: !isBoard });
  const board = useLeads(apiFilters, { enabled: isBoard });
  const q = isBoard ? board : paged;
  const { leads: listAll, total: listTotal } = flattenLeads(paged.data);
  const listLeads = useMemo(() => filterLeads(listAll, debounced), [listAll, debounced]);
  const boardLeads = board.data?.leads ?? [];
  const boardTotal = board.data?.total ?? boardLeads.length;
  const columns = useMemo(() => groupByStage(boardLeads), [boardLeads]);
  const total = isBoard ? boardTotal : listTotal;
  const activeCount = countLeadFilters(filters);
  const ch = useCollapsingHeader();

  const onEndReached = useCallback(() => {
    if (paged.hasNextPage && !paged.isFetchingNextPage && !paged.isError) paged.fetchNextPage();
  }, [paged]);

  const open = (id: string) => router.push(`/m/leads/${id}`);
  const doDelete = (l: Lead) => {
    setRowAction(null);
    confirmDelete({ title: `Delete ${l.name ?? "this lead"}?`, message: "The lead is archived and hidden from the pipeline.", confirmLabel: "Delete" }, () => del.mutate(l.id));
  };

  const toolbar = (
    <View style={{ gap: spacing.md, paddingBottom: spacing.sm }}>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Search name, phone, email…" />
      <View style={styles.toolbarRow}>
        <Pressable style={styles.filterBtn} onPress={() => setSheetOpen(true)} accessibilityRole="button" accessibilityLabel={activeCount ? `Filter and sort, ${activeCount} applied` : "Filter and sort"}>
          <Feather name="sliders" size={15} color={activeCount ? palette.brand : palette.ink} />
          <Text style={{ fontWeight: fontWeight.medium, color: activeCount ? palette.brand : palette.ink }}>Filter & sort{activeCount ? ` · ${activeCount}` : ""}</Text>
        </Pressable>
        {activeCount > 0 ? <Pressable onPress={() => setFilters({ ...EMPTY_LEAD_FILTERS })} style={styles.clearBtn} accessibilityRole="button" accessibilityLabel="Clear filters"><Text variant="caption" style={{ color: palette.danger, fontWeight: fontWeight.medium }}>Clear</Text></Pressable> : null}
      </View>
    </View>
  );

  const switcher = (
    <View style={styles.controls}>
      <Segmented options={[{ key: "list", label: "List" }, { key: "board", label: "Board" }]} value={view} onChange={setView} />
    </View>
  );
  // Rows already loaded stay on screen when a later page or a refresh fails.
  const failed = q.isError && !q.data;
  const floating = !isBoard && !q.isLoading && !failed;

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title="Leads" subtitle={q.isLoading || !q.data ? undefined : `${total} in pipeline`} />
      {floating ? null : switcher}

      {q.isLoading ? (
        <><View style={{ paddingHorizontal: spacing.lg }}>{toolbar}</View><SkeletonList count={8} /></>
      ) : failed ? (
        <ErrorState message={(q.error as any)?.message} onRetry={() => q.refetch()} />
      ) : !isBoard ? (
        // The switch, search and filters float over the list and slide away on scroll down.
        <View style={{ flex: 1, overflow: "hidden" }}>
          <FlashList
            data={listLeads}
            keyExtractor={(l) => l.id}
            renderItem={({ item, index }) => (
              <SwipeableLeadRow lead={item} onPress={() => open(item.id)} onLongPress={() => setRowAction(item)} hintCandidate={index === 0} />
            )}
            {...ch.listProps}
            ListHeaderComponent={ch.spacer}
            contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 96 }}
            onEndReached={onEndReached}
            onEndReachedThreshold={0.4}
            refreshing={paged.isRefetching && !paged.isFetchingNextPage}
            onRefresh={() => paged.refetch()}
            ListEmptyComponent={debounced || activeCount ? <SearchEmptyState query={debounced || "these filters"} /> : <EmptyState icon="trending-up" title="No leads" message="New leads will appear here." actionLabel="Add a lead" onAction={() => navRouter.push("/m/leads/new" as any)} />}
            ListFooterComponent={
              paged.isFetchingNextPage ? <SkeletonList count={2} />
                : paged.isFetchNextPageError ? <Button label="Load more" variant="secondary" size="sm" onPress={() => paged.fetchNextPage()} style={{ alignSelf: "center", marginTop: spacing.sm }} />
                : null
            }
          />
          <CollapsingHeader controller={ch}>
            {switcher}
            <View style={{ paddingHorizontal: spacing.lg }}>{toolbar}</View>
          </CollapsingHeader>
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: spacing.lg }}>
            {toolbar}
            {boardTotal > boardLeads.length ? (
              <Text variant="caption" tone="muted" style={{ marginBottom: spacing.sm }}>
                Showing {boardLeads.length} of {boardTotal}
              </Text>
            ) : null}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.board}>
            {columns.map((col) => (
              <View key={col.key} style={styles.column}>
                <View style={styles.colHeader}>
                  <View style={[styles.colDot, { backgroundColor: toneColor(col.tone) }]} />
                  <Text variant="label" numberOfLines={1} style={{ flex: 1 }}>{col.label}</Text>
                  <View style={styles.countBadge}><Text variant="caption" tone="muted">{col.leads.length}</Text></View>
                </View>
                <ScrollView showsVerticalScrollIndicator={false}>
                  {col.leads.length === 0 ? <Text variant="caption" tone="faint" style={{ padding: spacing.sm }}>None</Text> : null}
                  {col.leads.map((l) => <LeadCard key={l.id} lead={l} compact onPress={() => open(l.id)} onLongPress={() => setRowAction(l)} />)}
                </ScrollView>
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      <FAB label="Add lead" onPress={() => router.push("/m/leads/new" as any)} />

      <LeadFilters visible={sheetOpen} onClose={() => setSheetOpen(false)} value={filters} onApply={setFilters} rmOptions={rmOptions} />

      <BottomSheet visible={!!rowAction} onClose={() => setRowAction(null)} title={rowAction?.name ?? "Lead"}>
        <Button label="Edit lead" variant="secondary" full icon={<Feather name="edit-2" size={15} color={palette.ink} />} onPress={() => { const id = rowAction?.id; setRowAction(null); if (id) router.push(`/m/leads/new?editId=${id}` as any); }} style={{ marginBottom: spacing.sm }} />
        <Button label="Delete lead" variant="danger" full loading={del.isPending} icon={<Feather name="trash-2" size={15} color={palette.white} />} onPress={() => rowAction && doDelete(rowAction)} />
      </BottomSheet>
    </View>
  );
}

function toneColor(t: string): string {
  return t === "success" ? palette.success : t === "warning" ? palette.warning : t === "danger" ? palette.danger : t === "violet" ? palette.violet : t === "info" ? palette.info : palette.muted;
}

const styles = StyleSheet.create({
  controls: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md },
  toolbarRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  filterBtn: { flexDirection: "row", alignItems: "center", gap: spacing.xs, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.line, borderRadius: radius.md, paddingHorizontal: spacing.md, minHeight: 44 },
  clearBtn: { minHeight: 44, minWidth: 44, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  board: { paddingHorizontal: spacing.lg, paddingBottom: 96, gap: spacing.md },
  column: { width: 230, backgroundColor: palette.surfaceSunken, borderRadius: 14, padding: spacing.sm, marginRight: spacing.md },
  colHeader: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.xs, paddingVertical: spacing.sm },
  colDot: { width: 8, height: 8, borderRadius: 4 },
  countBadge: { backgroundColor: palette.surface, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
});
