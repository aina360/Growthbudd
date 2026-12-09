/**
 * The top of Home: a card in the firm's own colour — greeting by time of day,
 * the date, the role, and the attendance state in one tap (Clock in · Working
 * since · Done for the day). It replaced the plain greeting and the separate
 * "You haven't clocked in" banner, so the first thing on the screen is both
 * welcoming and the first action of the day.
 */
import React from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { Text } from "../../components/ui/Text";
import { Skeleton } from "../../components/ui/Skeleton";
import { GradientFill, shade } from "../../components/ui/Gradient";
import { useBrand } from "../../theme/brand";
import { palette, spacing, radius, fontWeight } from "../../theme/tokens";
import { isClockedIn, timeLabel, type AttendanceRow } from "../attendance/api";

const OFF_DAY = new Set(["week_off", "holiday", "on_leave"]);

function greeting(now = new Date()): string {
  const h = new Date(now.getTime() + 330 * 60_000).getUTCHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

function dateLine(now = new Date()): string {
  return now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
}

export function HomeHero({ name, role, license, loading, attendanceLoaded, today }: {
  name: string;
  role?: string | null;
  license?: string | null;
  loading?: boolean;
  /** Attendance answered (so "not clocked in" is a fact, not a gap). */
  attendanceLoaded: boolean;
  today?: AttendanceRow;
}) {
  const router = useRouter();
  const { brand } = useBrand();
  const inNow = isClockedIn(today);
  const done = !!today?.clock_in_at && !inNow;
  const off = OFF_DAY.has(String(today?.status ?? ""));

  let clock: { icon: React.ComponentProps<typeof Feather>["name"]; text: string; cta: boolean } | null = null;
  if (attendanceLoaded && !off) {
    clock = inNow ? { icon: "clock", text: `Working since ${timeLabel(today?.last_punch_kind === "in" && today?.last_punch_at ? today.last_punch_at : today?.clock_in_at)}`, cta: false }
      : done ? { icon: "check-circle", text: `Clocked out ${timeLabel(today?.clock_out_at)}`, cta: false }
      : { icon: "log-in", text: "Clock in", cta: true };
  }

  return (
    <View style={styles.card}>
      <GradientFill from={brand} to={shade(brand, -0.35)} />
      {/* Two soft circles for depth — decoration only. */}
      <View style={[styles.blob, { width: 160, height: 160, right: -50, top: -60 }]} pointerEvents="none" />
      <View style={[styles.blob, { width: 90, height: 90, right: 60, bottom: -50 }]} pointerEvents="none" />

      {loading ? (
        <View style={{ gap: spacing.sm }}><Skeleton width="55%" height={24} /><Skeleton width="40%" height={14} /></View>
      ) : (
        <>
          <Text style={styles.date}>{dateLine()}</Text>
          <Text style={styles.hello} numberOfLines={1}>{greeting()}, {name}</Text>
          <View style={styles.metaRow}>
            {role ? <View style={styles.pill}><Text style={styles.pillTxt} numberOfLines={1}>{role}</Text></View> : null}
            {license && license !== "active" ? <View style={styles.pill}><Text style={styles.pillTxt}>{license.replace("_", " ")}</Text></View> : null}
          </View>
        </>
      )}

      {clock ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push("/m/attendance" as any)}
          style={({ pressed }) => [clock!.cta ? styles.clockCta : styles.clockChip, pressed && { opacity: 0.85 }]}
        >
          <Feather name={clock.icon} size={15} color={clock.cta ? brand : palette.white} />
          <Text style={[styles.clockTxt, { color: clock.cta ? brand : palette.white }]}>{clock.text}</Text>
          <Feather name="chevron-right" size={15} color={clock.cta ? brand : "rgba(255,255,255,0.8)"} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg + 4, overflow: "hidden", padding: spacing.lg, minHeight: 132 },
  blob: { position: "absolute", borderRadius: 999, backgroundColor: "rgba(255,255,255,0.09)" },
  date: { color: "rgba(255,255,255,0.82)", fontSize: 13, fontWeight: fontWeight.medium },
  hello: { color: palette.white, fontSize: 22, fontWeight: fontWeight.bold, marginTop: 2, letterSpacing: -0.3 },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: spacing.sm },
  pill: { backgroundColor: "rgba(255,255,255,0.18)", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  pillTxt: { color: palette.white, fontSize: 12, fontWeight: fontWeight.semibold, textTransform: "capitalize" },
  clockCta: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: palette.white, borderRadius: 999, paddingHorizontal: 14, minHeight: 40, marginTop: spacing.md },
  clockChip: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: "rgba(255,255,255,0.18)", borderRadius: 999, paddingHorizontal: 12, minHeight: 36, marginTop: spacing.md },
  clockTxt: { fontSize: 14, fontWeight: fontWeight.semibold },
});
