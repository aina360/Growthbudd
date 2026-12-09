/**
 * The headline card at the top of a module list (SIPs at risk, SLA breached):
 * tinted green when all is clear and red when something needs attention, with
 * an icon, the label, the big figure and one line under it.
 */
import React from "react";
import { View, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { Text } from "./Text";
import { palette, spacing, radius, fontWeight } from "../../theme/tokens";
import { toneColors, type Tone } from "../../theme";

export function StatusHero({ label, value, sub, tone, icon }: { label: string; value: string; sub?: string; tone: Tone; icon: React.ComponentProps<typeof Feather>["name"] }) {
  const tc = toneColors(tone);
  return (
    <View style={[styles.card, { backgroundColor: tc.bg, borderColor: tc.fg + "33" }]}>
      <View style={[styles.icon, { backgroundColor: palette.surface }]}><Feather name={icon} size={20} color={tc.fg} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="caption" style={{ color: tc.fg, fontWeight: fontWeight.semibold, letterSpacing: 0.5 }} numberOfLines={1}>{label.toUpperCase()}</Text>
        <Text style={[styles.value, { color: palette.ink }]} numberOfLines={1}>{value}</Text>
        {sub ? <Text variant="caption" style={{ color: palette.ink70 }} numberOfLines={1}>{sub}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", gap: spacing.md, borderRadius: radius.lg, borderWidth: 1, padding: spacing.lg, marginBottom: spacing.md },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  value: { fontSize: 24, lineHeight: 30, fontWeight: fontWeight.bold, letterSpacing: -0.4 },
});
