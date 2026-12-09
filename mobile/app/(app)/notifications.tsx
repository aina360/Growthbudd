/**
 * Notification inbox — what the firm's engine has been trying to tell this RM
 * (birthdays today, SLA breaches, workflow alerts), grouped by India day
 * (Today · Yesterday · date). Unread carry a dot; tapping opens the linked
 * record and marks it read.
 */

import React from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { Screen } from "../../src/components/ui/Screen";
import { Card } from "../../src/components/ui/Card";
import { Text } from "../../src/components/ui/Text";
import { Skeleton } from "../../src/components/ui/Skeleton";
import { ScreenHeader } from "../../src/components/ui/ScreenHeader";
import { ErrorState } from "../../src/components/states";
import { useNotifications, useMarkRead, isUnread, unreadCount, type AppNotification } from "../../src/features/notifications/api";
import { groupByDay } from "../../src/features/notifications/group";
import { toMobileRoute } from "../../src/features/command-center/api";
import { timeAgo, fmtTime } from "../../src/lib/format";
import { spacing, palette, radius, fontWeight } from "../../src/theme/tokens";
import { toneColors } from "../../src/theme";

export default function Notifications() {
  const router = useRouter();
  const { data, isLoading, isError, error, isRefetching, refetch } = useNotifications();
  const markRead = useMarkRead();

  const rows = data?.notifications ?? [];
  const groups = React.useMemo(() => groupByDay(rows), [rows]);
  const unread = unreadCount(data);

  const open = (n: AppNotification) => {
    if (isUnread(n)) markRead.mutate({ ids: [n.id] });
    // Server hrefs are web paths; only follow ones this app can actually render.
    const route = n.linkUrl ? toMobileRoute(n.linkUrl) : null;
    if (route) router.push(route as any);
  };

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader
        title="Notifications"
        subtitle={unread ? `${unread} unread` : "All caught up"}
        right={
          unread > 0 ? (
            <Pressable onPress={() => markRead.mutate({ all: true })} disabled={markRead.isPending} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.xs }}>
              <Text variant="caption" style={{ color: palette.brand, fontWeight: fontWeight.semibold }}>Mark all read</Text>
            </Pressable>
          ) : undefined
        }
      />
      <Screen scroll padded onRefresh={refetch} refreshing={isRefetching} contentStyle={{ paddingTop: spacing.lg, paddingBottom: spacing["3xl"] }}>
        {isLoading ? (
          <><Skeleton width="100%" height={64} /><Skeleton width="100%" height={64} style={{ marginTop: spacing.sm }} /></>
        ) : isError && !data ? (
          // A failed load is not "nothing to catch up on".
          <ErrorState message={(error as any)?.message} onRetry={() => refetch()} />
        ) : rows.length === 0 ? (
          <View style={{ alignItems: "center", paddingTop: spacing["2xl"], gap: spacing.md }}>
            <View style={styles.emptyIcon}><Feather name="bell" size={20} color={palette.faint} /></View>
            <Text variant="body" tone="muted">Nothing to catch up on.</Text>
          </View>
        ) : (
          groups.map((g) => (
            <View key={g.key || "undated"} style={{ marginBottom: spacing.lg }}>
              <Text variant="caption" tone="faint" style={styles.dayTitle} accessibilityRole="header">{g.label.toUpperCase()}</Text>
              <Card flat style={{ padding: 0, overflow: "hidden" }}>
                {g.items.map((n, i) => (
                  <Pressable key={n.id ?? i} accessibilityRole="button" style={[styles.row, i < g.items.length - 1 && styles.divider, isUnread(n) && styles.unreadRow]} onPress={() => open(n)}>
                    <View style={[styles.dot, { backgroundColor: isUnread(n) ? palette.brand : "transparent" }]} />
                    <View style={{ flex: 1 }}>
                      <Text variant="body" numberOfLines={2} style={{ fontWeight: (isUnread(n) ? fontWeight.semibold : fontWeight.regular) }}>{n.title ?? "Notification"}</Text>
                      {n.body ? <Text variant="caption" tone="muted" numberOfLines={2} style={{ marginTop: 2 }}>{n.body}</Text> : null}
                      {/* The day is the header: today shows how long ago, older days the time. */}
                      <Text variant="caption" tone="faint" style={{ marginTop: 4 }}>{g.label === "Today" ? timeAgo(n.createdAt) : fmtTime(n.createdAt)}</Text>
                    </View>
                    {n.linkUrl && toMobileRoute(n.linkUrl) ? <Feather name="chevron-right" size={16} color={palette.faint} /> : null}
                  </Pressable>
                ))}
              </Card>
            </View>
          ))
        )}
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  dayTitle: { letterSpacing: 0.6, marginBottom: spacing.sm },
  row: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.lg },
  unreadRow: { backgroundColor: palette.brandLight },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
  emptyIcon: { width: 48, height: 48, borderRadius: radius.pill, backgroundColor: palette.surfaceSunken, alignItems: "center", justifyContent: "center" },
});
