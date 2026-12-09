/**
 * The New task form's pickers, shared by the single request and the request
 * table: a tappable "search…" box, and the firm's Scheme Master search.
 */

import React, { useState } from "react";
import { View, Pressable, ScrollView, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { Text } from "../../components/ui/Text";
import { SearchBar } from "../../components/ui/SearchBar";
import { BottomSheet } from "../../components/ui/BottomSheet";
import { useSchemeSearch, type SchemeHit } from "../proposals/api";
import { palette, radius, spacing } from "../../theme/tokens";

export function Pick({ label, value, onPress, onClear }: { label: string; value?: string | null; onPress: () => void; onClear?: () => void }) {
  return (
    <View style={{ marginBottom: spacing.lg }}>
      <Text variant="label" tone="muted" style={{ marginBottom: spacing.xs }}>{label}</Text>
      <View style={{ flexDirection: "row", gap: spacing.sm, alignItems: "center" }}>
        <Pressable onPress={onPress} style={styles.pickBox} accessibilityRole="button">
          <Feather name="search" size={15} color={palette.faint} />
          <Text style={{ flex: 1, color: value ? palette.ink : palette.faint }} numberOfLines={1}>{value || "Search…"}</Text>
        </Pressable>
        {onClear ? <Pressable onPress={onClear} hitSlop={8} accessibilityLabel="Clear"><Feather name="x" size={18} color={palette.muted} /></Pressable> : null}
      </View>
    </View>
  );
}

export function SchemePicker({ onClose, onPick }: { onClose: () => void; onPick: (s: SchemeHit) => void }) {
  const [q, setQ] = useState("");
  const res = useSchemeSearch(q, null, { regularOnly: false });
  return (
    <BottomSheet visible onClose={onClose} title="Pick a scheme">
      {res.data?.masterEmpty ? <Text variant="caption" style={{ color: palette.warning, marginBottom: spacing.sm }}>The firm's Scheme Master is empty — sync it in the CRM first.</Text> : null}
      <SearchBar value={q} onChangeText={setQ} placeholder="Search the Scheme Master…" />
      <ScrollView style={{ maxHeight: 360, marginTop: spacing.sm }} keyboardShouldPersistTaps="handled">
        {(res.data?.schemes ?? []).map((s) => (
          <Pressable key={s.schemeCode} style={styles.item} onPress={() => onPick(s)}>
            <View style={{ flex: 1 }}><Text variant="body" numberOfLines={2}>{s.schemeName}</Text><Text variant="caption" tone="muted" numberOfLines={1}>{[s.amc, s.category].filter(Boolean).join(" · ")}</Text></View>
          </Pressable>
        ))}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  pickBox: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm, borderWidth: 1, borderColor: palette.line, borderRadius: radius.md, paddingHorizontal: spacing.md, minHeight: 46, backgroundColor: palette.surface },
  item: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.lineSoft },
});
