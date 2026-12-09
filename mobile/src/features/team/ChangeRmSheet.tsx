/**
 * Change RM — pick the team member who owns a client (rmId) or a lead
 * (ownerId). Saved through the record's own PATCH, so the server's rules
 * (inside the firm, who may reassign) decide; this only offers the list.
 */
import React from "react";
import { View, Pressable, StyleSheet, ScrollView } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BottomSheet } from "../../components/ui/BottomSheet";
import { SearchBar } from "../../components/ui/SearchBar";
import { Text } from "../../components/ui/Text";
import { api } from "../../api/client";
import { toast } from "../../lib/toast";
import { initials } from "../../lib/format";
import { palette, spacing, fontWeight } from "../../theme/tokens";
import { toneColors } from "../../theme";
import { useTeam } from "./api";

export function ChangeRmSheet({ visible, onClose, subject, id, currentId, title, onPick }: {
  visible: boolean; onClose: () => void; subject?: "investor" | "lead"; id?: string; currentId?: string | null;
  /** Any other "pick a team member" (e.g. bulk reassign tasks): called instead of saving. */
  title?: string; onPick?: (userId: string, name: string) => void;
}) {
  const qc = useQueryClient();
  const team = useTeam();
  const [q, setQ] = React.useState("");
  React.useEffect(() => { if (!visible) setQ(""); }, [visible]);
  const people = (team.data?.rows ?? [])
    .filter((m) => (m.status ?? "active") === "active" && m.name)
    .filter((m) => !q || m.name!.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));

  const save = useMutation({
    mutationFn: (userId: string) =>
      subject === "investor" ? api.patch(`/api/investors/${id}`, { rmId: userId }) : api.patch(`/api/leads/${id}`, { ownerId: userId }),
    onSuccess: () => {
      for (const k of subject === "investor" ? [["investor-full", id], ["investor", id], ["investors"]] : [["lead-full", id], ["lead", id], ["leads"]]) qc.invalidateQueries({ queryKey: k });
      toast.success(subject === "investor" ? "RM changed" : "Owner changed");
      onClose();
    },
    onError: (e: any) => toast.error(e?.message ?? "Couldn't change"),
  });

  return (
    <BottomSheet visible={visible} onClose={onClose} title={title ?? (subject === "investor" ? "Change RM" : "Change owner")}>
      <SearchBar value={q} onChangeText={setQ} placeholder="Search the team…" />
      <ScrollView style={{ maxHeight: 380, marginTop: spacing.sm }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {team.isLoading ? <Text tone="muted" style={{ padding: spacing.lg }}>Loading…</Text> : null}
        {people.map((m) => {
          const cur = m.id === currentId;
          const tc = toneColors(cur ? "success" : "brand");
          return (
            <Pressable
              key={m.id}
              accessibilityRole="button"
              accessibilityLabel={`Assign to ${m.name}`}
              disabled={cur || save.isPending}
              onPress={() => (onPick ? (onPick(m.id, m.name ?? ""), onClose()) : save.mutate(m.id))}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: palette.surfaceSunken }]}
            >
              <View style={[styles.avatar, { backgroundColor: tc.bg }]}><Text style={{ color: tc.fg, fontWeight: fontWeight.bold, fontSize: 12 }}>{initials(m.name)}</Text></View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ fontWeight: fontWeight.semibold }}>{m.name}</Text>
                {m.department || m.roles?.length ? <Text variant="caption" tone="muted" numberOfLines={1}>{m.department || (m.roles ?? []).join(", ").replace(/_/g, " ")}</Text> : null}
              </View>
              {cur ? <Feather name="check" size={16} color={tc.fg} /> : save.isPending && save.variables === m.id ? <Text variant="caption" tone="muted">Saving…</Text> : null}
            </Pressable>
          );
        })}
        {!team.isLoading && people.length === 0 ? <Text tone="muted" style={{ padding: spacing.lg }}>No one matches.</Text> : null}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.lineSoft },
  avatar: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
});
