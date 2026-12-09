/**
 * CollapsibleSection — one card of a form. On a long form its title row folds
 * and unfolds it; folded, the row says what is in it ("3 of 5 filled"). A
 * short form passes `collapsible={false}` and gets the plain titled card.
 */

import React from "react";
import { View, Pressable, StyleSheet, type ViewStyle } from "react-native";
import { Feather } from "@expo/vector-icons";
import { Text } from "../ui/Text";
import { palette, spacing, fontSize, fontWeight } from "../../theme/tokens";
import { toneColors, type Tone } from "../../theme";
import { sectionLook } from "../../theme/sectionLook";

export function CollapsibleSection({
  title,
  summary,
  open,
  onToggle,
  collapsible = true,
  children,
  footer,
  style,
  icon,
  tone,
  plain = false,
}: {
  title?: string;
  /** A small icon in a tinted circle before the title. */
  icon?: React.ComponentProps<typeof Feather>["name"];
  tone?: Tone;
  /** No icon even when titled (the look is otherwise automatic from the title). */
  plain?: boolean;
  /** The folded line, e.g. "3 of 5 filled". */
  summary?: string;
  open: boolean;
  onToggle?: () => void;
  collapsible?: boolean;
  children: React.ReactNode;
  /** Shown under the card's body whether it is folded or not (e.g. a live notice). */
  footer?: React.ReactNode;
  style?: ViewStyle;
}) {
  const folds = collapsible && !!title && !!onToggle;
  const shown = !folds || open;
  const look = title && !plain ? sectionLook(title, icon, tone) : null;
  const tc = toneColors(look?.tone ?? "brand");
  const badge = look ? <View style={[styles.icon, { backgroundColor: tc.bg }]}><Feather name={look.icon as any} size={14} color={tc.fg} /></View> : null;
  return (
    <View style={[styles.section, style]}>
      {folds ? (
        <Pressable
          onPress={onToggle}
          style={[styles.head, shown && styles.headOpen]}
          accessibilityRole="button"
          accessibilityState={{ expanded: shown }}
          accessibilityLabel={shown ? title : `${title}${summary ? `, ${summary}` : ""}`}
        >
          {badge}
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.title, look && { color: palette.ink70 }]}>{title!.toUpperCase()}</Text>
            {!shown && summary ? <Text variant="caption" style={{ color: palette.ink70 }} numberOfLines={1}>{summary}</Text> : null}
          </View>
          <Feather name={shown ? "chevron-up" : "chevron-down"} size={18} color={palette.muted} />
        </Pressable>
      ) : title ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.md }}>
          {badge}
          <Text style={[styles.title, look && { color: palette.ink70 }]}>{title.toUpperCase()}</Text>
        </View>
      ) : null}
      {shown ? children : null}
      {footer}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.line,
    borderRadius: 16,
    padding: spacing.lg,
    marginBottom: spacing.lg,
  },
  // 44pt tall, reaching into the card's padding so the visual stays compact.
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 44, marginTop: -spacing.sm, marginBottom: -spacing.sm },
  headOpen: { marginBottom: spacing.xs },
  icon: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  title: {
    fontSize: fontSize.xs,
    fontWeight: fontWeight.bold,
    letterSpacing: 0.6,
    color: palette.muted,
  },
});
