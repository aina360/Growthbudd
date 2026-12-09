/**
 * Search + notifications + avatar — the global actions on every tab's header.
 * Shared by the Tabs navigator header (Home, More, …) and by ScreenHeader when
 * a list screen is mounted as a tab (Clients, Leads, Activities), so every tab
 * root carries the same three buttons.
 */

import React, { useState } from "react";
import { View, Pressable, Text, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Feather, MaterialCommunityIcons } from "@expo/vector-icons";
import { palette, TOUCH_MIN } from "../theme/tokens";
import { HeaderProfileButton } from "./HeaderProfileButton";
import { NotificationsSheet } from "../features/notifications/NotificationsSheet";
import { useNotifications, unreadCount } from "../features/notifications/api";
import { BirthdaysSheet, useAnniversaries } from "../features/birthdays/BirthdaysSheet";
import { useBirthdays } from "../features/birthdays/api";

export function HeaderActions({ onBrand = false }: { onBrand?: boolean } = {}) {
  const router = useRouter();
  const ink = onBrand ? palette.white : palette.ink;
  const { data } = useNotifications();
  const unread = unreadCount(data);
  const [notifOpen, setNotifOpen] = useState(false);
  const [bdayOpen, setBdayOpen] = useState(false);
  const bdays = useBirthdays();
  const annivToday = useAnniversaries().filter((t) => t.days_until === 0).length;
  const bdayToday = (bdays.data?.today.length ?? 0) + annivToday;
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Pressable
        onPress={() => router.push("/search" as any)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Search"
        style={styles.btn}
      >
        <Feather name="search" size={20} color={ink} />
      </Pressable>
      <Pressable
        onPress={() => setBdayOpen(true)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={bdayToday ? `Birthdays and anniversaries, ${bdayToday} today` : "Birthdays and anniversaries"}
        style={styles.btn}
      >
        <MaterialCommunityIcons name="cake-variant-outline" size={22} color={ink} />
        {bdayToday > 0 ? (
          <View style={[styles.badge, onBrand ? { backgroundColor: palette.white } : { backgroundColor: palette.brand }]}>
            <Text style={[styles.badgeTxt, onBrand && { color: palette.brand }]} allowFontScaling={false}>{bdayToday > 9 ? "9+" : bdayToday}</Text>
          </View>
        ) : null}
      </Pressable>
      <Pressable
        onPress={() => setNotifOpen(true)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={unread ? `Notifications, ${unread} unread` : "Notifications"}
        style={styles.btn}
      >
        <Feather name="bell" size={20} color={ink} />
        {unread > 0 ? (
          <View style={styles.badge}>
            {/* A fixed 16px bubble: its digits must not grow with the font setting. */}
            <Text style={styles.badgeTxt} allowFontScaling={false}>{unread > 9 ? "9+" : unread}</Text>
          </View>
        ) : null}
      </Pressable>
      <HeaderProfileButton onBrand={onBrand} />
      <NotificationsSheet visible={notifOpen} onClose={() => setNotifOpen(false)} />
      <BirthdaysSheet visible={bdayOpen} onClose={() => setBdayOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  btn: { width: TOUCH_MIN, height: TOUCH_MIN, alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", top: 8, right: 6, minWidth: 16, height: 16, borderRadius: 8, backgroundColor: palette.danger, alignItems: "center", justifyContent: "center", paddingHorizontal: 3 },
  badgeTxt: { color: palette.white, fontSize: 10, fontWeight: "700" },
});
