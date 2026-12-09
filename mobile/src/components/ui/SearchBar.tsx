/**
 * SearchBar — debounced search input used on every list screen. Controlled
 * value + onChangeText; the parent debounces before hitting the API.
 */

import React from "react";
import { View, TextInput, Pressable, StyleSheet, Platform } from "react-native";
import { Feather } from "@expo/vector-icons";
import { palette, radius, spacing, fontSize, fontScale } from "../../theme/tokens";

export function SearchBar({
  value,
  onChangeText,
  placeholder = "Search…",
  autoFocus = false,
}: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  /** Opens the keyboard with the screen — for the dedicated search screen, where
   *  typing is the only reason the user is there. Leave off inside lists. */
  autoFocus?: boolean;
}) {
  // Focus shows as the bar's own brand border — the browser's default ring
  // (orange on some themes) drew a second box inside the field.
  const [focused, setFocused] = React.useState(false);
  return (
    <View style={[styles.wrap, focused && { borderColor: palette.brand, borderWidth: 1.5 }]}>
      <Feather name="search" size={18} color={focused ? palette.brand : palette.faint} />
      <TextInput
        style={[styles.input, Platform.OS === "web" && ({ outlineStyle: "none" } as any)]}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={palette.faint}
        maxFontSizeMultiplier={fontScale.text}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        autoFocus={autoFocus}
      />
      {value.length > 0 ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => onChangeText("")} hitSlop={10}>
          <Feather name="x" size={18} color={palette.faint} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.line,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    height: 44,
  },
  input: { flex: 1, fontSize: fontSize.md, color: palette.ink, padding: 0 },
});
