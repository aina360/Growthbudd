/**
 * Segmented control — a compact toggle (e.g. List / Board, or detail tabs).
 */

import React from "react";
import { View, Pressable, ScrollView, StyleSheet } from "react-native";
import { palette, radius, spacing, colorScheme } from "../../theme/tokens";
import { Text } from "./Text";

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  scrollable,
}: {
  options: { key: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  /** Many or long labels: each is as wide as its text plus padding, and the
   *  row scrolls sideways when they do not all fit. */
  scrollable?: boolean;
}) {
  const row = (
    <View style={[styles.wrap, scrollable && styles.wrapScrollable]}>
      {options.map((o) => {
        const active = o.key === value;
        return (
          <Pressable key={o.key} onPress={() => onChange(o.key)} style={[styles.seg, scrollable && styles.segScrollable, active && styles.active]} accessibilityRole="tab" accessibilityState={{ selected: active }}>
            <Text variant="label" dense style={{ color: active ? palette.ink : palette.muted }}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
  if (!scrollable) return row;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
      {row}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", backgroundColor: palette.surfaceSunken, borderRadius: radius.md, padding: 3 },
  seg: { flex: 1, alignItems: "center", paddingVertical: spacing.sm, borderRadius: radius.sm },
  scrollContent: { flexGrow: 1 },
  wrapScrollable: { flexGrow: 1, gap: spacing.xs },
  segScrollable: { flexGrow: 1, flexShrink: 0, flexBasis: "auto", paddingHorizontal: spacing.md },
  // Dark: the raised segment is a lighter step (a shadow can't lift on black).
  active: { backgroundColor: colorScheme === "dark" ? palette.line : palette.surface, shadowColor: palette.shadow, shadowOpacity: 0.06, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
});
