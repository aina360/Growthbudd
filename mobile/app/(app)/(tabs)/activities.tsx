/**
 * Work — follow-ups, tasks, meetings and calls in one tab. The switch is a
 * coloured segmented pill (each kind keeps its colour across the app); the
 * follow-up cards carry an avatar, a red / amber due pill and one-tap call or
 * WhatsApp.
 */
import React, { useState } from "react";
import { View, ScrollView, Pressable, RefreshControl, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import Tasks from "./tasks";
import Activities from "../m/activities/index";
import Meetings from "../m/review-meetings/index";
import { Card, Text, Button } from "../../../src/components/ui";
import { SectionHeading } from "../../../src/components/ui/SectionHeading";
import { EmptyState, ErrorState, LoadingState } from "../../../src/components/states";
import { useMyDay } from "../../../src/features/dashboard/api";
import { startCall } from "../../../src/features/activities/callAndLog";
import { openWhatsApp } from "../../../src/features/activities/whatsapp";
import { spacing, palette, radius, fontWeight } from "../../../src/theme/tokens";
import { toneColors, type Tone } from "../../../src/theme";
import { fmtDateTime, initials, titleCase } from "../../../src/lib/format";

type Section = "Follow-ups" | "Tasks" | "Meetings" | "Calls";
const SECTIONS: { key: Section; icon: React.ComponentProps<typeof Feather>["name"]; tone: Tone }[] = [
  { key: "Follow-ups", icon: "phone-forwarded", tone: "brand" },
  { key: "Tasks", icon: "check-square", tone: "warning" },
  { key: "Meetings", icon: "calendar", tone: "info" },
  { key: "Calls", icon: "phone-call", tone: "success" },
];

export default function Work() {
  const [section, setSection] = useState<Section>("Follow-ups");
  return <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
    <View style={styles.switchWrap}>
      <View style={styles.switch} accessibilityRole="tablist">
        {SECTIONS.map(({ key, icon, tone }) => {
          const on = section === key;
          const tc = toneColors(tone);
          return (
            <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => setSection(key)} style={[styles.tab, on && styles.tabOn]}>
              <Feather name={icon} size={15} color={on ? tc.fg : palette.faint} />
              <Text variant="caption" numberOfLines={1} style={{ color: on ? palette.ink : palette.muted, fontWeight: on ? fontWeight.bold : fontWeight.medium }}>{key}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
    {section === "Tasks" ? <Tasks /> : section === "Meetings" ? <Meetings embedded /> : section === "Calls" ? <Activities embedded /> : <Followups />}
  </View>;
}

function Followups() {
  const router = useRouter();
  const day = useMyDay();
  if (day.isLoading) return <LoadingState />;
  if (day.isError && !day.data) return <ErrorState message={(day.error as any)?.message} onRetry={() => day.refetch()} />;
  // Only rows that can be opened; a name or date the server left out reads "Lead" / no time.
  const rows = (Array.isArray(day.data?.followups) ? day.data!.followups : []).filter((r) => r && typeof r.id === "string");
  const overdue = rows.filter((r) => r.overdue).length;
  return <ScrollView refreshControl={<RefreshControl refreshing={day.isRefetching} onRefresh={() => day.refetch()} />} contentContainerStyle={{ padding: spacing.lg, paddingTop: 0, gap: spacing.md }}>
    <SectionHeading text="Due and overdue follow-ups" icon="phone-forwarded" tone="brand" style={{ marginTop: spacing.md, marginBottom: 0 }}
      right={overdue ? <View style={[styles.pill, { backgroundColor: toneColors("danger").bg }]}><Text style={{ color: toneColors("danger").fg, fontSize: 12, fontWeight: fontWeight.bold }}>{overdue} overdue</Text></View> : null} />
    {!rows.length ? <EmptyState icon="phone-call" title="No follow-ups due" actionLabel="Open leads" onAction={() => router.push("/(app)/(tabs)/leads" as any)} /> : null}
    {rows.map((row) => {
      const name = row.name || "Lead";
      const phone = typeof row.phone === "string" && row.phone ? row.phone : null;
      const due = row.overdue ? toneColors("danger") : toneColors("warning");
      return (
        <Card key={row.id} onPress={() => router.push(`/m/leads/${row.id}` as any)} style={{ ...styles.card, borderLeftColor: due.fg }}>
          <View style={styles.top}>
            <View style={[styles.avatar, { backgroundColor: toneColors("brand").bg }]}><Text style={{ color: toneColors("brand").fg, fontWeight: fontWeight.bold }}>{initials(name)}</Text></View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text variant="subtitle" numberOfLines={1}>{name}</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 3, flexWrap: "wrap" }}>
                <View style={[styles.pill, { backgroundColor: due.bg }]}>
                  <Feather name={row.overdue ? "alert-circle" : "clock"} size={11} color={due.fg} />
                  <Text style={{ color: due.fg, fontSize: 12, fontWeight: fontWeight.semibold }}>{row.overdue ? "Overdue" : "Due today"}</Text>
                </View>
                {fmtDateTime(row.next_follow_up_at) ? <Text variant="caption" tone="muted">{fmtDateTime(row.next_follow_up_at)}</Text> : null}
              </View>
              {row.stage ? <Text variant="caption" tone="faint" style={{ marginTop: 2 }}>{titleCase(row.stage)}</Text> : null}
            </View>
          </View>
          <View style={styles.actions}>
            {phone ? <Act icon="phone" label="Call" tone="brand" onPress={() => startCall({ subjectType: "lead", subjectId: row.id, name, phone })} /> : null}
            {phone ? <Act icon="message-circle" label="WhatsApp" tone="success" onPress={() => openWhatsApp({ phone, subjectType: "lead", subjectId: row.id, name })} /> : null}
            <Act icon="arrow-right" label="Open" tone="neutral" onPress={() => router.push(`/m/leads/${row.id}` as any)} />
          </View>
        </Card>
      );
    })}
    {rows.length ? <Button label="All leads" variant="secondary" onPress={() => router.push("/(app)/(tabs)/leads" as any)} /> : null}
  </ScrollView>;
}

function Act({ icon, label, tone, onPress }: { icon: React.ComponentProps<typeof Feather>["name"]; label: string; tone: Tone; onPress: () => void }) {
  const tc = toneColors(tone);
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.act, { backgroundColor: tc.bg }, pressed && { opacity: 0.8 }]}>
      <Feather name={icon} size={15} color={tc.fg} />
      <Text variant="caption" style={{ color: tc.fg, fontWeight: fontWeight.semibold }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  switchWrap: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.sm },
  switch: { flexDirection: "row", backgroundColor: palette.surfaceSunken, borderRadius: radius.md, padding: 3, gap: 3 },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2, minHeight: 50, borderRadius: radius.sm },
  tabOn: { backgroundColor: palette.surface, shadowColor: "#0f172a", shadowOpacity: 0.07, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  card: { borderLeftWidth: 4 },
  top: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  pill: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  actions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md },
  act: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 40, borderRadius: radius.md },
});
