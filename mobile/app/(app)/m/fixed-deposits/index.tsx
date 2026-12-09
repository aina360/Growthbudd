/**
 * Fixed deposits — every FD the viewer can see (access follows the client):
 * the live book, what matures in the next 30 days, and the ones past maturity
 * whose status still needs updating. Tap one for its details; + records one.
 */

import { Feather } from "@expo/vector-icons";
import { toneColors, type Tone } from "../../../../src/theme";
import { EmptyState, SearchEmptyState } from "../../../../src/components/states";
import React, { useEffect, useState } from "react";
import { View, Pressable, ScrollView, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { FlashList } from "@shopify/flash-list";
import { Text } from "../../../../src/components/ui/Text";
import { Skeleton } from "../../../../src/components/ui/Skeleton";
import { ScreenHeader } from "../../../../src/components/ui/ScreenHeader";
import { SearchBar } from "../../../../src/components/ui/SearchBar";
import { FAB } from "../../../../src/components/ui/FAB";
import { LoadError } from "../../../../src/features/investors/LoadError";
import { useFds, type FdFilters } from "../../../../src/features/fixed-deposits/api";
import { FdRowCard } from "../../../../src/features/fixed-deposits/FdRowCard";
import { inr } from "../../../../src/lib/format";
import { spacing, palette, radius, fontWeight } from "../../../../src/theme/tokens";

const FILTERS: Array<{ key: string; label: string; f: FdFilters }> = [
  { key: "live", label: "Live", f: { status: "live" } },
  { key: "m30", label: "Maturing in 30 days", f: { status: "live", within: 30 } },
  { key: "all", label: "All", f: { status: "all" } },
];

export default function FixedDepositsList() {
  const router = useRouter();
  const [filter, setFilter] = useState("live");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { const t = setTimeout(() => setQ(search), 300); return () => clearTimeout(t); }, [search]);
  const active = FILTERS.find((x) => x.key === filter)!;
  const { data, isLoading, isError, error, refetch, isRefetching } = useFds({ ...active.f, q });
  const rows = (Array.isArray(data?.rows) ? data!.rows : []).filter((r) => r && r.id);
  const t = data?.totals;

  const header = (
    <View>
      {t ? (
        <View style={styles.ribbon}>
          <Metric label="Live" icon="archive" tone="success" value={String(t.liveCount ?? 0)} sub={t.livePrincipal ? inr(t.livePrincipal) : undefined} />
          <Metric label="Matures in 30d" icon="clock" tone="warning" value={String(t.maturing30 ?? 0)} sub={t.maturing30Amount ? inr(t.maturing30Amount) : undefined} />
          <Metric label="Past maturity" icon="alert-circle" tone="danger" value={String(t.overdue ?? 0)} alarm={Number(t.overdue) > 0} />
        </View>
      ) : null}
      <SearchBar value={search} onChangeText={setSearch} placeholder="Search client, bank or FD number…" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {FILTERS.map((x) => (
          <Pressable key={x.key} onPress={() => setFilter(x.key)} style={[styles.chip, filter === x.key && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: filter === x.key }}>
            <Text variant="caption" style={{ color: filter === x.key ? palette.white : palette.muted, fontWeight: fontWeight.semibold }}>{x.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title="Fixed Deposits" />
      {isError && !data ? <LoadError error={error} onRetry={() => refetch()} /> : isLoading && !data ? (
        <View style={{ padding: spacing.lg }}><Skeleton width="100%" height={72} /><Skeleton width="100%" height={72} style={{ marginTop: spacing.sm }} /></View>
      ) : (
        <FlashList
          data={rows}
          keyExtractor={(r) => r.id}
          ListHeaderComponent={header}
          contentContainerStyle={{ padding: spacing.lg, paddingBottom: 120 }}
          onRefresh={refetch}
          refreshing={isRefetching}
          ListEmptyComponent={q.trim() ? <SearchEmptyState query={q.trim()} /> : <EmptyState icon="archive" title="No fixed deposits here" actionLabel="Record FD" onAction={() => router.push("/m/fixed-deposits/new" as any)} />}
          renderItem={({ item }) => <FdRowCard r={item} onPress={() => router.push(`/m/fixed-deposits/${item.id}${item.investorName ? `?name=${encodeURIComponent(item.investorName)}` : ""}` as any)} showClient />}
        />
      )}
      <FAB icon="plus" label="Record FD" onPress={() => router.push("/m/fixed-deposits/new" as any)} />
    </View>
  );
}

function Metric({ label, value, sub, alarm, icon, tone }: { label: string; value: string; sub?: string; alarm?: boolean; icon: React.ComponentProps<typeof Feather>["name"]; tone: Tone }) {
  const tc = toneColors(tone);
  return (
    <View style={{ flex: 1, alignItems: "center", gap: 2 }}>
      <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: tc.bg, alignItems: "center", justifyContent: "center", marginBottom: 2 }}><Feather name={icon} size={13} color={tc.fg} /></View>
      <Text style={{ fontSize: 17, fontWeight: fontWeight.bold, color: alarm ? palette.danger : value === "0" ? palette.faint : palette.ink }}>{value}</Text>
      <Text variant="caption" tone="muted" numberOfLines={1}>{label}</Text>
      {sub ? <Text variant="caption" tone="faint" numberOfLines={1}>{sub}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  ribbon: { flexDirection: "row", alignItems: "flex-start", backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.line, borderRadius: radius.md, paddingVertical: spacing.md, marginBottom: spacing.md },
  chips: { gap: spacing.sm, paddingVertical: spacing.md },
  chip: { paddingHorizontal: spacing.lg, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.line },
  chipOn: { backgroundColor: palette.brand, borderColor: palette.brand },
});
