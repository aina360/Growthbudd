/**
 * Discovery (Fact-find) — every fact-find whose client or lead the viewer can
 * see, newest first, with its status and health score (the CRM's
 * /dashboard/discovery). Tap one to open the editor; + starts one.
 */

import { Feather } from "@expo/vector-icons";
import { toneColors } from "../../../../src/theme";
import React, { useMemo, useState } from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { FlashList } from "@shopify/flash-list";
import { Card } from "../../../../src/components/ui/Card";
import { Text } from "../../../../src/components/ui/Text";
import { StatusPill } from "../../../../src/components/ui/StatusPill";
import { Skeleton } from "../../../../src/components/ui/Skeleton";
import { ScreenHeader } from "../../../../src/components/ui/ScreenHeader";
import { SearchBar } from "../../../../src/components/ui/SearchBar";
import { FAB } from "../../../../src/components/ui/FAB";
import { LoadError } from "../../../../src/features/investors/LoadError";
import { numOrNull, safeTitle } from "../../../../src/features/investors/safe";
import { useDiscoveries, STATUS_TONE, type DiscoveryRow } from "../../../../src/features/discovery/api";
import { NewDiscoverySheet } from "../../../../src/features/discovery/NewDiscoverySheet";
import { scoreColor } from "../../../../src/features/discovery/HealthSnapshot";
import { timeAgo } from "../../../../src/lib/format";
import { spacing, palette, radius, fontWeight } from "../../../../src/theme/tokens";

/** Every word must match the title (the client / lead's name) or the review type. */
function matches(r: DiscoveryRow, words: string[]): boolean {
  const hay = `${r.title ?? ""} ${r.reviewType ?? ""}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

export default function DiscoveryList() {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [starting, setStarting] = useState(false);
  const { data, isLoading, isError, error, refetch, isRefetching } = useDiscoveries();
  const all = useMemo(() => (Array.isArray(data) ? data.filter((r) => r && r.id) : []), [data]);
  const q = search.trim().toLowerCase();
  const rows = useMemo(() => {
    const words = q.split(/\s+/).filter(Boolean).slice(0, 6);
    return words.length ? all.filter((r) => matches(r, words)) : all;
  }, [all, q]);
  const submitted = all.filter((r) => r.status === "submitted").length;

  const header = (
    <View>
      {submitted > 0 ? (
        <View style={styles.banner}>
          <Text variant="label" style={{ color: palette.warning }}>
            {submitted} discovery{submitted === 1 ? "" : "s"} submitted by clients and awaiting your review.
          </Text>
        </View>
      ) : null}
      <SearchBar value={search} onChangeText={setSearch} placeholder="Search by client, lead or title…" />
      <View style={{ height: spacing.md }} />
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title="Discovery (Fact-find)" />
      {isError && !data ? <LoadError error={error} onRetry={refetch} what="list" /> : isLoading && !data ? (
        <View style={{ padding: spacing.lg }}><Skeleton width="100%" height={72} /><Skeleton width="100%" height={72} style={{ marginTop: spacing.sm }} /></View>
      ) : (
        <FlashList
          data={rows}
          keyExtractor={(r) => r.id}
          ListHeaderComponent={header}
          contentContainerStyle={{ padding: spacing.lg, paddingBottom: 120 }}
          onRefresh={refetch}
          refreshing={isRefetching}
          ListEmptyComponent={
            <Text variant="body" tone="muted" style={{ textAlign: "center", marginTop: spacing["2xl"] }}>
              {q ? `No discoveries match “${search.trim()}”.` : "No discoveries yet."}
            </Text>
          }
          renderItem={({ item }) => <Row r={item} onPress={() => router.push(`/m/discovery/${item.id}` as any)} />}
        />
      )}
      <FAB icon="plus" label="New discovery" onPress={() => setStarting(true)} />
      <NewDiscoverySheet
        visible={starting}
        onClose={() => setStarting(false)}
        onCreated={(id) => { setStarting(false); router.push(`/m/discovery/${id}` as any); }}
      />
    </View>
  );
}

function Row({ r, onPress }: { r: DiscoveryRow; onPress: () => void }) {
  const raw = numOrNull(r.healthScore);
  const score = raw == null ? null : Math.round(raw);
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      <Card style={{ marginBottom: spacing.sm }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
          <View style={[styles.icon, { backgroundColor: toneColors(r.subjectType === "lead" ? "violet" : "info").bg }]}>
            <Feather name={r.subjectType === "lead" ? "user-plus" : "compass"} size={17} color={toneColors(r.subjectType === "lead" ? "violet" : "info").fg} />
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="body" style={{ color: palette.ink, fontWeight: fontWeight.semibold }} numberOfLines={1}>{r.title || "Untitled discovery"}</Text>
            {r.reviewType ? <Text variant="caption" tone="muted" numberOfLines={1}>{r.reviewType}</Text> : null}
          </View>
          <View style={{ alignItems: "center", gap: 2 }} accessibilityLabel={score != null ? `Health ${score}` : "Health not scored"}>
            <View style={[styles.score, { borderColor: score != null ? scoreColor(score) : palette.line }]}>
              <Text style={{ fontSize: 15, fontWeight: fontWeight.bold, color: score != null ? scoreColor(score) : palette.faint }}>
                {score != null ? score : "—"}
              </Text>
            </View>
            <Text variant="caption" tone="faint" style={{ fontSize: 11 }}>Health</Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.sm, marginLeft: 36 + spacing.sm }}>
          <StatusPill label={safeTitle(r.status) || "Draft"} tone={STATUS_TONE[String(r.status)] ?? "neutral"} size="sm" />
          <Text variant="caption" tone="muted">{r.subjectType === "lead" ? "Lead" : "Client"}</Text>
          <Text variant="caption" tone="faint" style={{ marginLeft: "auto" }}>{timeAgo(r.updatedAt)}</Text>
        </View>
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  score: { width: 40, height: 40, borderRadius: 20, borderWidth: 3, alignItems: "center", justifyContent: "center" },
  banner: { borderWidth: 1, borderColor: palette.warning, backgroundColor: palette.warningBg, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, marginBottom: spacing.md },
});
