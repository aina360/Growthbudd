/**
 * NotificationPopup — a card that drops in from the top when a NEW
 * notification arrives while the app is open (the web's desktop pop-up, on
 * the phone). Tap opens what it is about and marks it read; × or 8 seconds
 * dismisses it (it stays unread in the bell).
 *
 * New = an unread notification this launch has not seen. The first load only
 * records what is already there, so opening the app never replays old ones.
 * The list is re-read every 60 s while the app is in front, at once when the
 * app comes back to the front, and at once when a push lands (the OS banner is
 * off in the foreground — this card replaces it, so nothing shows twice).
 */
import React from "react";
import { View, Pressable, StyleSheet, AppState } from "react-native";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import Animated, { FadeInUp, FadeOutUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../../api/client";
import { Text } from "../../components/ui/Text";
import { palette, spacing, radius, fontWeight, shadow } from "../../theme/tokens";
import { toMobileRoute } from "../command-center/api";
import { normalizeNotifications, useMarkRead, isUnread, type AppNotification, type NotificationsResponse } from "./api";
import { addForegroundPushListener } from "../../lib/push";

const POLL_MS = 60_000;
const SHOW_MS = 8_000;

export function NotificationPopup(): React.ReactElement | null {
  const router = useRouter();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const markRead = useMarkRead();
  const [active, setActive] = React.useState(AppState.currentState === "active");
  const seen = React.useRef<Set<string> | null>(null);
  const [shown, setShown] = React.useState<{ n: AppNotification; more: number } | null>(null);

  // Same cache entry as the bell, so a new one also updates the badge.
  const { data } = useQuery({
    queryKey: ["notifications", false],
    queryFn: () => api.get<NotificationsResponse>("/api/notifications"),
    select: normalizeNotifications,
    refetchInterval: active ? POLL_MS : false,
    refetchIntervalInBackground: false,
  });

  React.useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      setActive(s === "active");
      if (s === "active") qc.invalidateQueries({ queryKey: ["notifications"] });
    });
    const push = addForegroundPushListener(() => qc.invalidateQueries({ queryKey: ["notifications"] }));
    return () => { sub.remove(); push.remove(); };
  }, [qc]);

  React.useEffect(() => {
    const list = data?.notifications;
    if (!list) return;
    if (!seen.current) {
      seen.current = new Set(list.map((n) => n.id));
      return;
    }
    const fresh = list.filter((n) => n.id && !seen.current!.has(n.id) && isUnread(n));
    list.forEach((n) => seen.current!.add(n.id));
    if (!fresh.length) return;
    setShown({ n: fresh[0], more: fresh.length - 1 });
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  }, [data]);

  React.useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(null), SHOW_MS);
    return () => clearTimeout(t);
  }, [shown]);

  if (!shown) return null;
  const { n, more } = shown;
  const open = () => {
    setShown(null);
    if (more > 0) return router.push("/notifications" as any);
    markRead.mutate({ ids: [n.id] });
    const route = n.linkUrl ? toMobileRoute(n.linkUrl) : null;
    router.push((route ?? "/notifications") as any);
  };

  return (
    <Animated.View entering={FadeInUp.duration(220)} exiting={FadeOutUp.duration(180)} style={[styles.wrap, { top: insets.top + spacing.sm }]} pointerEvents="box-none">
      <View style={styles.card}>
        <Pressable accessibilityRole="button" accessibilityLabel={`New notification: ${n.title ?? ""}. Open`} onPress={open} style={styles.body}>
          <View style={styles.icon}><Feather name="bell" size={16} color={palette.brand} /></View>
          <View style={{ flex: 1 }}>
            <Text variant="body" numberOfLines={1} style={{ fontWeight: fontWeight.semibold, color: palette.ink }}>
              {more > 0 ? `${more + 1} new notifications` : n.title ?? "New notification"}
            </Text>
            <Text variant="caption" tone="muted" numberOfLines={2}>
              {more > 0 ? `Latest: ${n.title ?? ""}` : n.body ?? "Tap to open"}
            </Text>
          </View>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={() => setShown(null)} hitSlop={8} style={styles.close}>
          <Feather name="x" size={16} color={palette.muted} />
        </Pressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: spacing.md, right: spacing.md, zIndex: 1000, elevation: 20 },
  card: { flexDirection: "row", alignItems: "center", backgroundColor: palette.surface, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: palette.line, ...shadow.card },
  body: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md, minHeight: 60 },
  icon: { width: 34, height: 34, borderRadius: 17, backgroundColor: palette.brandLight, alignItems: "center", justifyContent: "center" },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
