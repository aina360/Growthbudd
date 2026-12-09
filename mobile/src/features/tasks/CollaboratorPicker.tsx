/**
 * Collaborators — teammates who work on a task with its assignee (CRM 0301,
 * web TeamMultiSelect / CollaboratorNames). Up to MAX_COLLABORATORS, never the
 * assignee. Someone who may not change who is on the task sees the names
 * only; an id no longer in the team reads "A former colleague".
 */

import React, { useState } from "react";
import { View, Pressable, ScrollView, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { Text } from "../../components/ui/Text";
import { SearchBar } from "../../components/ui/SearchBar";
import { BottomSheet } from "../../components/ui/BottomSheet";
import { palette, radius, spacing, fontWeight } from "../../theme/tokens";
import { MAX_COLLABORATORS, cleanCollaborators } from "./collaborators";

export interface Person { value: string; label: string }

export function CollaboratorPicker({ label = "Collaborators", value, onChange, people, exclude, readOnly = false, nameOf }: {
  label?: string;
  value: string[];
  onChange?: (ids: string[]) => void;
  /** Active teammates who can be added. */
  people: Person[];
  /** The assignee — already on the task. */
  exclude?: string | null;
  readOnly?: boolean;
  /** Names for ids not in `people` (e.g. a former colleague). */
  nameOf?: (id: string) => string | null;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ids = cleanCollaborators(value, exclude);
  const name = (id: string) => people.find((p) => p.value === id)?.label ?? nameOf?.(id) ?? "A former colleague";
  const full = ids.length >= MAX_COLLABORATORS;
  const term = q.trim().toLowerCase();
  const choices = people.filter((p) => p.value !== exclude && !ids.includes(p.value) && (!term || p.label.toLowerCase().includes(term)));
  const close = () => { setOpen(false); setQ(""); };

  return (
    <View style={{ marginBottom: spacing.lg }}>
      <Text variant="label" tone="muted" style={{ marginBottom: spacing.xs }}>{label}</Text>
      {readOnly ? (
        <Text variant="body" tone={ids.length ? undefined : "muted"}>{ids.length ? ids.map(name).join(", ") : "None"}</Text>
      ) : (
        <View style={styles.wrap}>
          {ids.map((id) => (
            <View key={id} style={styles.pill}>
              <Text variant="caption" style={{ color: palette.ink, fontWeight: fontWeight.medium }} numberOfLines={1}>{name(id)}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${name(id)}`} hitSlop={10} onPress={() => onChange?.(ids.filter((x) => x !== id))}>
                <Feather name="x" size={13} color={palette.muted} />
              </Pressable>
            </View>
          ))}
          {!full ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Add a collaborator" onPress={() => setOpen(true)} style={[styles.pill, styles.add]}>
              <Feather name="plus" size={13} color={palette.brand} />
              <Text variant="caption" style={{ color: palette.brand, fontWeight: fontWeight.semibold }}>Add</Text>
            </Pressable>
          ) : null}
        </View>
      )}
      {!readOnly ? (
        <BottomSheet visible={open} onClose={close} title="Add a collaborator">
          <SearchBar value={q} onChangeText={setQ} placeholder="Search the team…" />
          <ScrollView style={{ maxHeight: 360, marginTop: spacing.sm }} keyboardShouldPersistTaps="handled">
            {choices.length === 0 ? <Text variant="caption" tone="muted" style={{ padding: spacing.md }}>No one else to add.</Text> : null}
            {choices.map((p) => (
              <Pressable key={p.value} style={styles.option} accessibilityRole="button" onPress={() => { onChange?.([...ids, p.value].slice(0, MAX_COLLABORATORS)); close(); }}>
                <Text variant="body" style={{ flex: 1 }} numberOfLines={1}>{p.label}</Text>
                <Feather name="plus-circle" size={16} color={palette.brand} />
              </Pressable>
            ))}
          </ScrollView>
        </BottomSheet>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, maxWidth: "100%", paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, borderColor: palette.line, backgroundColor: palette.surface },
  add: { borderStyle: "dashed", borderColor: palette.brand },
  option: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.md, paddingHorizontal: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.lineSoft },
});
