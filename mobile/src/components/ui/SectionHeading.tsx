/**
 * The app's section heading: a small icon in a tinted circle and an uppercase
 * title. Icon and colour come from sectionLook (by what the section is about)
 * unless the screen passes its own.
 */
import React from "react";
import { View, StyleSheet, type ViewStyle } from "react-native";
import { Feather } from "@expo/vector-icons";
import { Text } from "./Text";
import { palette, spacing, fontWeight } from "../../theme/tokens";
import { toneColors, type Tone } from "../../theme";
import { sectionLook } from "../../theme/sectionLook";
import { asIcon } from "../../lib/icons";

export function SectionHeading({ text, icon, tone, right, style }: { text: string; icon?: string; tone?: Tone; right?: React.ReactNode; style?: ViewStyle }) {
  const look = sectionLook(text, icon, tone);
  const tc = toneColors(look.tone);
  return (
    <View style={[styles.row, style]} accessibilityRole="header">
      <View style={[styles.icon, { backgroundColor: tc.bg }]}><Feather name={asIcon(look.icon)} size={12} color={tc.fg} /></View>
      <Text variant="caption" style={styles.text} numberOfLines={1}>{text.toUpperCase()}</Text>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.xl, marginBottom: spacing.sm },
  icon: { width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  text: { flex: 1, letterSpacing: 0.6, color: palette.ink70, fontWeight: fontWeight.semibold },
});
