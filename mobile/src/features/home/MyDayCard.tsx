/**
 * "My day" on Home: Yesterday · Today · Tomorrow, and for that day the work
 * that matters — tasks completed / pending, meetings scheduled / completed /
 * due, new leads, follow-ups, calls. Each tile opens its list. A figure the
 * server could not count is "—", never 0. Tomorrow shows only what can happen
 * tomorrow (nothing is completed yet); yesterday's open meetings read "Not
 * updated" — a meeting that happened but was never marked done.
 */
import React from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { Card } from "../../components/ui/Card";
import { Text } from "../../components/ui/Text";
import { Segmented } from "../../components/ui/Segmented";
import { Skeleton } from "../../components/ui/Skeleton";
import { palette, spacing, radius, fontWeight } from "../../theme/tokens";
import { toneColors, type Tone } from "../../theme";
import { useDaySummary, type DayKey } from "./daySummary";

interface Tile { key: string; label: string; value: number | null; icon: React.ComponentProps<typeof Feather>["name"]; tone: Tone; route: string; alarm?: boolean }

export function MyDayCard() {
  const router = useRouter();
  const [day, setDay] = React.useState<DayKey>("today");
  const { data, isLoading, isError, refetch } = useDaySummary(day);

  const tiles: Tile[] = [];
  if (data) {
    if (day !== "tomorrow") tiles.push({ key: "tc", label: "Tasks completed", value: data.tasks.completed, icon: "check-circle", tone: "success", route: "/(app)/(tabs)/tasks?status=completed" });
    tiles.push({ key: "tp", label: day === "yesterday" ? "Tasks left open" : "Tasks pending", value: data.tasks.pending, icon: "check-square", tone: day === "yesterday" ? "danger" : "warning", route: day === "today" ? "/(app)/(tabs)/tasks?view=to_me&due=today" : "/(app)/(tabs)/tasks?view=to_me", alarm: day === "yesterday" });
    if (day === "today" && (data.tasks.overdue ?? 0) > 0) tiles.push({ key: "to", label: "Tasks overdue", value: data.tasks.overdue, icon: "alert-circle", tone: "danger", route: "/(app)/(tabs)/tasks?view=to_me&due=overdue", alarm: true });
    tiles.push({ key: "ms", label: "Meetings scheduled", value: data.meetings.scheduled, icon: "calendar", tone: "info", route: "/m/review-meetings" });
    if (day !== "tomorrow") tiles.push({ key: "mc", label: "Meetings completed", value: data.meetings.completed, icon: "check", tone: "success", route: "/m/review-meetings" });
    tiles.push({ key: "md", label: day === "yesterday" ? "Meetings not updated" : day === "today" ? "Meetings due" : "Meetings due", value: data.meetings.due, icon: "clock", tone: day === "yesterday" ? "danger" : "brand", route: "/m/review-meetings", alarm: day === "yesterday" });
    if (day !== "tomorrow") tiles.push({ key: "ln", label: "New leads", value: data.leads.new, icon: "user-plus", tone: "violet", route: "/(app)/(tabs)/leads" });
    tiles.push({ key: "lf", label: "Lead follow-ups", value: data.leads.followups, icon: "phone-forwarded", tone: "brand", route: "/(app)/(tabs)/leads" });
    if (day !== "tomorrow") tiles.push({ key: "cl", label: "Calls logged", value: data.calls.logged, icon: "phone-call", tone: "neutral", route: "/(app)/(tabs)/activities" });
  }

  return (
    <Card style={{ marginTop: spacing.lg, padding: spacing.md }}>
      <View style={styles.head}>
        <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: toneColors("brand").bg, alignItems: "center", justifyContent: "center" }}>
          <Feather name="activity" size={13} color={toneColors("brand").fg} />
        </View>
        <Text variant="caption" style={{ letterSpacing: 0.6, flex: 1, color: palette.ink70, fontWeight: fontWeight.semibold }}>MY DAY</Text>
      </View>
      <Segmented<DayKey>
        options={[{ key: "yesterday", label: "Yesterday" }, { key: "today", label: "Today" }, { key: "tomorrow", label: "Tomorrow" }]}
        value={day}
        onChange={setDay}
      />
      {isLoading ? (
        <View style={styles.grid}>{[0, 1, 2, 3].map((i) => <View key={i} style={styles.cell}><Skeleton width="100%" height={62} /></View>)}</View>
      ) : isError || !data ? (
        <Pressable accessibilityRole="button" onPress={() => refetch()} style={{ minHeight: 48, justifyContent: "center", marginTop: spacing.sm }}>
          <Text tone="danger">Couldn't load this day. <Text tone="brand">Try again</Text></Text>
        </Pressable>
      ) : (
        <View style={styles.grid}>
          {tiles.map((t) => {
            const c = toneColors(t.tone);
            const quiet = t.value === 0 || t.value == null;
            return (
              <View key={t.key} style={styles.cell}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${t.label}: ${t.value ?? "not available"}`}
                onPress={() => router.push(t.route as any)}
                style={({ pressed }) => [styles.tile, t.alarm && !quiet && { backgroundColor: toneColors("danger").bg }, pressed && { opacity: 0.85 }]}
              >
                <View style={[styles.chip, { backgroundColor: c.bg }]}>
                  <Feather name={t.icon} size={15} color={c.fg} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.value, { color: quiet ? palette.faint : t.alarm ? toneColors("danger").fg : palette.ink }]} numberOfLines={1}>
                    {t.value == null ? "—" : t.value.toLocaleString("en-IN")}
                  </Text>
                  <Text variant="caption" tone="muted" numberOfLines={2}>{t.label}</Text>
                </View>
              </Pressable>
              </View>
            );
          })}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.sm },
  grid: { flexDirection: "row", flexWrap: "wrap", marginTop: spacing.sm, marginHorizontal: -4 },
  cell: { width: "50%", padding: 4 },
  tile: { flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: palette.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: palette.line, borderRadius: radius.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, minHeight: 62 },
  chip: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  value: { fontSize: 20, fontWeight: fontWeight.bold, lineHeight: 24 },
});
