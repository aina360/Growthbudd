/**
 * SelectField — labeled dropdown that opens a BottomSheet of options. The native
 * mobile replacement for a web <select>.
 */

import React, { useState } from "react";
import { View, Pressable, StyleSheet, ScrollView, TextInput } from "react-native";
import { Feather } from "@expo/vector-icons";
import { palette, radius, spacing, fontSize } from "../../theme/tokens";
import { useBrand } from "../../theme/brand";
import { Text } from "./Text";
import { BottomSheet } from "./BottomSheet";

export interface Option {
  value: string;
  label: string;
}

export function SelectField({
  label,
  value,
  options: optionsProp,
  onChange,
  placeholder = "Select…",
  required,
  disabled = false,
  error,
  searchable,
}: {
  label: string;
  value: string | null;
  options: Option[];
  onChange: (v: string) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  /** Validation message under the control (red border + line). */
  error?: string;
  /** A search box over the options — for long lists (countries, banks…). */
  searchable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  // A server list may carry null rows or non-string labels; show what is there.
  const options = (Array.isArray(optionsProp) ? optionsProp : [])
    .filter((o) => o && o.value != null)
    .map((o) => ({ ...o, label: typeof o.label === "string" ? o.label : o.label == null ? String(o.value) : String(o.label) }));
  const shown = searchable && q.trim() ? options.filter((o) => String(o?.label ?? "").toLowerCase().includes(q.trim().toLowerCase())) : options;
  const close = () => { setOpen(false); setQ(""); };
  const { brand, brandDark } = useBrand();
  const selected = options.find((o) => o.value === value);

  return (
    <View style={{ marginBottom: spacing.lg }}>
      <Text variant="label" tone="muted" style={{ marginBottom: spacing.xs }}>
        {label}
        {required ? <Text style={{ color: palette.danger }}> *</Text> : null}
      </Text>
      <Pressable disabled={disabled} accessibilityRole="button" accessibilityLabel={`${label}, ${selected?.label ?? placeholder}`} accessibilityState={{ disabled }} style={[styles.control, error ? { borderColor: palette.danger } : null, disabled && { opacity: 0.5 }]} onPress={() => setOpen(true)}>
        <Text style={{ color: selected ? palette.ink : palette.faint, fontSize: fontSize.md, flex: 1 }} numberOfLines={1}>
          {selected?.label ?? placeholder}
        </Text>
        <Feather name="chevron-down" size={18} color={palette.faint} />
      </Pressable>
      {error ? <Text variant="caption" tone="danger" style={{ marginTop: 4 }}>{error}</Text> : null}

      <BottomSheet visible={open} onClose={close} title={label}>
        {searchable ? (
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Search…"
            placeholderTextColor={palette.faint}
            autoCorrect={false}
            style={styles.search}
            accessibilityLabel={`Search ${label}`}
          />
        ) : null}
        <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: spacing.xs }} keyboardShouldPersistTaps="handled">
          {searchable && shown.length === 0 ? <Text variant="caption" tone="muted" style={{ padding: spacing.md }}>No match for “{q.trim()}”.</Text> : null}
          {shown.map((o, i) => (
            <Pressable
              key={`${o.value}-${i}`}
              accessibilityRole="button"
              accessibilityState={{ selected: o.value === value }}
              style={styles.option}
              onPress={() => {
                onChange(o.value);
                close();
              }}
            >
              <Text variant="body" style={{ color: o.value === value ? brandDark : palette.ink }}>
                {o.label}
              </Text>
              {o.value === value ? <Feather name="check" size={18} color={brand} /> : null}
            </Pressable>
          ))}
        </ScrollView>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  control: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: palette.line,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    height: 48,
    backgroundColor: palette.surface,
  },
  search: {
    borderWidth: 1,
    borderColor: palette.line,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    height: 44,
    fontSize: fontSize.md,
    color: palette.ink,
    backgroundColor: palette.surfaceAlt,
    marginBottom: spacing.sm,
  },
  option: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
  },
});
