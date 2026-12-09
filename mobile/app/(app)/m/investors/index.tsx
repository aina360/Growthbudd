/**
 * Clients (Investors) list — web-parity: the 8 KPI figures as one row of count
 * chips (tap to filter), debounced search, a full filter+sort sheet (segment /
 * category / tier / KYC / status / RM / date range + 10 sort options), a
 * virtualized infinite list of two-line client rows — swipe right to call,
 * left for WhatsApp / follow up, long-press for row actions (edit / delete) —
 * pull-to-refresh, and a create FAB. In the list the header slides away as you
 * scroll down and back as you scroll up. A List / Kanban switch opens the
 * web's Clients board by onboarding stage (long-press a card to move it, with
 * Undo; clients with no source lead can't move).
 */

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { View, StyleSheet, Pressable } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { ScreenHeader } from "../../../../src/components/ui/ScreenHeader";
import { SearchBar } from "../../../../src/components/ui/SearchBar";
import { FAB } from "../../../../src/components/ui/FAB";
import { Text } from "../../../../src/components/ui/Text";
import { Button } from "../../../../src/components/ui/Button";
import { BottomSheet } from "../../../../src/components/ui/BottomSheet";
import { SkeletonList } from "../../../../src/components/ui/Skeleton";
import { EmptyState, SearchEmptyState } from "../../../../src/components/states";
import { LoadError } from "../../../../src/features/investors/LoadError";
import { SavedCopyBanner } from "../../../../src/components/SavedCopyBanner";
import { useConnectivity } from "../../../../src/state/connectivity";
import { SwipeableClientRow } from "../../../../src/features/lists/SwipeableClientRow";
import { CountChip } from "../../../../src/features/lists/CountChips";
import { CollapsingHeader, useCollapsingHeader } from "../../../../src/features/lists/CollapsingHeader";
import { UndoToastHost } from "../../../../src/features/lists/UndoToastHost";
import { InvestorKpiStrip, type KpiQuick } from "../../../../src/features/investors/InvestorKpiStrip";
import { startCall } from "../../../../src/features/activities/callAndLog";
import { openWhatsApp } from "../../../../src/features/activities/whatsapp";
import { InvestorFilters, EMPTY_FILTERS, countActive, type UiFilters } from "../../../../src/features/investors/InvestorFilters";
import { useInvestors, flattenInvestors, useDeleteInvestor, useInvestorBoard, useMoveClientStage, useExitedCount, type Investor } from "../../../../src/features/investors/api";
import { ownPan } from "../../../../src/features/investors/client-types";
import { CLIENT_PHASE_STAGES, boardStage, isClientPhaseStage } from "../../../../src/features/investors/client-stages";
import { KanbanBoard, type KanbanMoveOutcome } from "../../../../src/components/domain/KanbanBoard";
import { LayoutSwitch } from "../../../../src/components/ui/LayoutSwitch";
import { toast } from "../../../../src/lib/toast";
import { inr } from "../../../../src/lib/format";
import { useTeam } from "../../../../src/features/team/api";
import { confirmDelete } from "../../../../src/lib/confirm";
import { palette, radius, spacing, fontWeight } from "../../../../src/theme/tokens";

function useDebounced<T>(value: T, delay = 350): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return v;
}

export default function InvestorsList() {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<UiFilters>({ ...EMPTY_FILTERS });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [rowAction, setRowAction] = useState<Investor | null>(null);
  const debounced = useDebounced(search);
  const del = useDeleteInvestor();
  const [layout, setLayout] = useState<"list" | "kanban">("list");
  // Exited / closed clients are hidden by default, as on the web list.
  const [showExited, setShowExited] = useState(false);
  // A KPI tile's filter — the tile counts ACTIVE clients, so the list does too.
  const [quick, setQuick] = useState<KpiQuick>("");
  const isKanban = layout === "kanban";
  const moveStage = useMoveClientStage();

  const rmTeam = useTeam();
  const rmOptions = rmTeam.data?.rows ?? [];
  // The row's second line names the RM; the list row carries only the id.
  const rmNames = useMemo(() => new Map(rmOptions.map((m) => [m.id, m.name ?? null])), [rmOptions]);
  const ch = useCollapsingHeader();

  const apiFilters = useMemo(
    () => ({
      q: debounced,
      segment: filters.segment.join(","),
      category: filters.category.join(","),
      tier: filters.tier.join(","),
      kyc: filters.kyc.join(","),
      status: filters.status.join(",") || (quick ? "active" : ""),
      rm: filters.rm.join(","),
      created_from: filters.created_from,
      created_to: filters.created_to,
      sort: filters.sort,
      dir: filters.dir,
      // Hidden unless a status is picked, a name is searched, or "show" is tapped.
      live: !filters.status.length && !quick && !debounced.trim() && !showExited ? "1" : undefined,
      quick: quick || undefined,
    }),
    [debounced, filters, showExited, quick]
  );
  const hidingExited = !!apiFilters.live;
  const exitedCount = useExitedCount(!filters.status.length && !debounced.trim()).data ?? 0;

  const query = useInvestors(apiFilters);
  const offline = useConnectivity((s) => !s.online);
  const { rows, total } = flattenInvestors(query.data);
  const board = useInvestorBoard(apiFilters, isKanban);
  const boardRows = (Array.isArray(board.data?.rows) ? board.data!.rows : []).filter((r) => r && r.id);
  const stageLabel = (key: string) => CLIENT_PHASE_STAGES.find((s) => s.key === key)?.label ?? key;
  const moveClient = async (inv: Investor, toStageKey: string): Promise<KanbanMoveOutcome | undefined> => {
    if (!inv.leadId || moveStage.isPending) return undefined;
    const leadId = inv.leadId;
    // Undo returns the client only to a stage on this board — never back into
    // the lead journey (e.g. won_lead), whose automations would run again.
    const from = inv.stageKey;
    let outcome: KanbanMoveOutcome | undefined;
    try {
      await moveStage.mutateAsync({ leadId, toStageKey });
      outcome = {
        message: `Moved to ${stageLabel(toStageKey)}`,
        undo: isClientPhaseStage(from) && from !== toStageKey
          ? async () => {
              try { await moveStage.mutateAsync({ leadId, toStageKey: from }); } catch { /* the app-wide mutation handler toasts why */ }
              await board.refetch();
            }
          : undefined,
      };
    } catch {
      /* the app-wide mutation handler toasts why */
    }
    await board.refetch();
    return outcome;
  };
  const activeCount = countActive(filters);

  const onEndReached = useCallback(() => {
    if (query.hasNextPage && !query.isFetchingNextPage) query.fetchNextPage();
  }, [query]);

  const doDelete = (inv: Investor) => {
    setRowAction(null);
    confirmDelete(
      { title: `Delete ${inv.name || "this client"}?`, message: "The client moves to Trash and can be restored within 30 days. A client who has left but may come back is better marked as exited (open the client → More).", confirmLabel: "Delete" },
      () => del.mutate(inv.id, { onSuccess: () => toast.success(`${inv.name || "Client"} moved to Trash`) })
    );
  };

  // Exited / closed clients: a chip beside Total clients replaces the old
  // "N exited clients are hidden — show" line. Only where it can matter: a
  // picked status, a search or a KPI filter already decides who is listed.
  const exitedToggle = exitedCount > 0 && !filters.status.length && !debounced.trim() && !quick ? (
    <CountChip
      label="Exited"
      value={exitedCount}
      icon={hidingExited ? "eye-off" : undefined}
      selected={!hidingExited}
      onPress={() => setShowExited((v) => !v)}
      accessibilityLabel={hidingExited ? `${exitedCount} exited clients hidden. Show them` : "Exited clients shown. Hide them"}
    />
  ) : null;

  const header = (
    <View style={styles.controls}>
      {(query.isError || offline) && rows.length ? <SavedCopyBanner savedAt={query.dataUpdatedAt} /> : null}
      <InvestorKpiStrip variant="chips" active={quick} onSelect={setQuick} extra={exitedToggle} />
      <SearchBar value={search} onChangeText={setSearch} placeholder="Search name, PAN, phone…" />
      <View style={styles.toolbar}>
        <Pressable style={styles.filterBtn} onPress={() => setSheetOpen(true)}>
          <Feather name="sliders" size={15} color={activeCount ? palette.brand : palette.ink} />
          <Text style={{ fontWeight: fontWeight.medium, color: activeCount ? palette.brand : palette.ink }}>
            Filter & sort{activeCount ? ` · ${activeCount}` : ""}
          </Text>
        </Pressable>
        {activeCount > 0 ? (
          <Pressable onPress={() => setFilters({ ...EMPTY_FILTERS })} hitSlop={8}>
            <Text variant="caption" style={{ color: palette.danger }}>Clear</Text>
          </Pressable>
        ) : null}
        <LayoutSwitch value={layout} onChange={setLayout} />
      </View>
    </View>
  );

  const renderBody = () => {
    if (isKanban) {
      if (board.isLoading) return (<><View style={{ paddingHorizontal: spacing.lg }}>{header}</View><SkeletonList count={6} /></>);
      if (board.isError) return <LoadError error={board.error} onRetry={() => board.refetch()} />;
      return (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: spacing.lg }}>{header}</View>
          <KanbanBoard<Investor>
            columns={CLIENT_PHASE_STAGES}
            items={boardRows}
            columnOf={(inv) => boardStage(inv.stageKey)}
            keyOf={(inv) => inv.id}
            onOpen={(inv) => router.push(`/m/investors/${inv.id}`)}
            onMove={moveClient}
            canMove={(inv) => !!inv.leadId}
            emptyText="No clients"
            renderCard={(inv) => {
              const money = [Number(inv.aum) > 0 ? `AUM ${inr(inv.aum)}` : null, Number(inv.activeSipAmount) > 0 ? `SIP ${inr(inv.activeSipAmount)}` : null].filter(Boolean).join(" · ");
              return (
                <View style={{ gap: 2 }}>
                  <Text variant="caption" style={{ fontWeight: fontWeight.semibold }} numberOfLines={1}>{inv.name || "Unnamed client"}</Text>
                  {ownPan(inv.pan) ? <Text variant="caption" tone="muted" numberOfLines={1}>{ownPan(inv.pan)}</Text> : null}
                  {money ? <Text variant="caption" tone="muted" numberOfLines={1}>{money}</Text> : null}
                  {!inv.leadId ? <Text variant="caption" tone="faint" numberOfLines={1}>No onboarding journey</Text> : null}
                </View>
              );
            }}
          />
        </View>
      );
    }
    if (query.isLoading) {
      return (<><View style={{ paddingHorizontal: spacing.lg }}>{header}</View><SkeletonList count={6} /></>);
    }
    // Rows already on the phone stay on screen when a refresh fails (no signal);
    // the banner in the header says so.
    if (query.isError && !rows.length) {
      return <LoadError error={query.error} onRetry={() => query.refetch()} />;
    }
    // The header floats over the list and slides away on scroll down.
    return (
      <View style={{ flex: 1, overflow: "hidden" }}>
        <FlashList
          data={rows}
          keyExtractor={(it) => it.id}
          renderItem={({ item, index }) => (
            <SwipeableClientRow
              investor={item}
              rmName={item.rmId ? rmNames.get(item.rmId) : null}
              onPress={() => router.push(`/m/investors/${item.id}`)}
              onLongPress={() => setRowAction(item)}
              hintCandidate={index === 0}
            />
          )}
          {...ch.listProps}
          ListHeaderComponent={ch.spacer}
          contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 96 }}
          onEndReached={onEndReached}
          onEndReachedThreshold={0.4}
          refreshing={query.isRefetching}
          onRefresh={() => query.refetch()}
          ListEmptyComponent={
            debounced || activeCount || quick ? (
              <SearchEmptyState query={debounced || "these filters"} />
            ) : (
              <EmptyState icon="users" title="No clients yet" message="Add your first client to get started." actionLabel="Add client" onAction={() => router.push("/m/investors/new" as any)} />
            )
          }
          ListFooterComponent={query.isFetchingNextPage ? <SkeletonList count={2} /> : null}
        />
        <CollapsingHeader controller={ch} style={{ paddingHorizontal: spacing.lg }}>{header}</CollapsingHeader>
      </View>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title="Clients" subtitle={query.isLoading ? undefined : `${total} client${total === 1 ? "" : "s"}`} />
      <View style={{ flex: 1 }}>{renderBody()}</View>
      <FAB label="Add client" onPress={() => router.push("/m/investors/new" as any)} />
      <UndoToastHost />

      <InvestorFilters
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        value={filters}
        onApply={setFilters}
        rmOptions={rmOptions}
      />

      <BottomSheet visible={!!rowAction} onClose={() => setRowAction(null)} title={rowAction?.name || "Client"}>
        {/* Reach the client without opening the record: Call arms the after-call
            prompt (outcome, notes, next follow-up); WhatsApp is logged on the
            client's timeline. */}
        {rowAction?.phone ? (
          <View style={{ flexDirection: "row", gap: spacing.sm, marginBottom: spacing.sm }}>
            <Button
              label="Call"
              full
              icon={<Feather name="phone" size={15} color={palette.white} />}
              onPress={() => {
                const inv = rowAction; setRowAction(null);
                if (inv?.phone) startCall({ subjectType: "investor", subjectId: inv.id, name: inv.name || "Client", phone: inv.phone });
              }}
              style={{ flex: 1 }}
            />
            <Button
              label="WhatsApp"
              variant="secondary"
              full
              icon={<Feather name="message-circle" size={15} color={palette.ink} />}
              onPress={() => {
                const inv = rowAction; setRowAction(null);
                if (inv && !openWhatsApp({ phone: inv.phone, subjectType: "investor", subjectId: inv.id, name: inv.name })) toast.error("This mobile number can't be used for WhatsApp.");
              }}
              style={{ flex: 1 }}
            />
          </View>
        ) : (
          <Text variant="caption" tone="muted" style={{ marginBottom: spacing.sm }}>No mobile number on file.</Text>
        )}
        <Button
          label="Follow up"
          variant="secondary"
          full
          icon={<Feather name="corner-up-right" size={15} color={palette.ink} />}
          onPress={() => {
            const inv = rowAction; setRowAction(null);
            if (inv) router.push({ pathname: "/m/tasks/new", params: { relatedInvestorId: inv.id, title: "Follow up with " + (inv.name || "client") } } as any);
          }}
          style={{ marginBottom: spacing.sm }}
        />
        <Button
          label="Edit client"
          variant="secondary"
          full
          icon={<Feather name="edit-2" size={15} color={palette.ink} />}
          onPress={() => { const id = rowAction?.id; setRowAction(null); if (id) router.push(`/m/investors/new?editId=${id}` as any); }}
          style={{ marginBottom: spacing.sm }}
        />
        <Button
          label="Delete client"
          variant="danger"
          full
          loading={del.isPending}
          icon={<Feather name="trash-2" size={15} color={palette.white} />}
          onPress={() => rowAction && doDelete(rowAction)}
        />
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  controls: { paddingTop: spacing.sm, paddingBottom: spacing.sm, gap: spacing.sm },
  toolbar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  filterBtn: { flexDirection: "row", alignItems: "center", gap: spacing.xs, minHeight: 44, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.line, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
});
