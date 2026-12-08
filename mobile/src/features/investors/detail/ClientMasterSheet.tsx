/**
 * Download client master — the web's "Download client master" popup
 * (ClientMasterDownload): which optional sections to add, with each one's
 * record count, then the PDF to the phone's share sheet. A section the
 * viewer's role cannot see is greyed and never sent.
 */

import React, { useEffect, useState } from "react";
import { View, Pressable, ActivityIndicator, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Text } from "../../../components/ui/Text";
import { Button } from "../../../components/ui/Button";
import { BottomSheet } from "../../../components/ui/BottomSheet";
import { palette, spacing, fontWeight } from "../../../theme/tokens";
import { toast } from "../../../lib/toast";
import { CLIENT_MASTER_SECTIONS, downloadClientMaster, useClientMasterSummary, type ClientMasterSection } from "../client-master";

export function ClientMasterSheet({ id, name, visible, onClose }: { id: string; name: string; visible: boolean; onClose: () => void }) {
  const summary = useClientMasterSummary(id, visible);
  const [picked, setPicked] = useState<Set<ClientMasterSection>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (visible) setPicked(new Set()); }, [visible]);

  const toggle = (k: ClientMasterSection) => {
    Haptics.selectionAsync().catch(() => {});
    setPicked((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  };

  const download = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // Only what the role may see is ever asked for.
      const ok = [...picked].filter((k) => summary.data?.available?.[k]);
      await downloadClientMaster(id, summary.data?.name ?? name, ok);
      onClose();
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't create the PDF");
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet visible={visible} onClose={() => { if (!busy) onClose(); }} title="Client master" scroll>
      <Text variant="caption" tone="muted" style={{ marginBottom: spacing.md }}>
        Always: client master, fixed deposits, cross-sell, review details and notes.
      </Text>
      <Text variant="label" tone="muted" style={{ letterSpacing: 0.5, marginBottom: spacing.xs }}>ALSO INCLUDE</Text>
      {summary.isLoading ? (
        <View style={styles.center}><ActivityIndicator color={palette.brand} /></View>
      ) : summary.isError ? (
        <Text variant="caption" tone="danger" style={{ marginVertical: spacing.sm }}>{(summary.error as any)?.message ?? "Couldn't count the records."}</Text>
      ) : (
        CLIENT_MASTER_SECTIONS.map((s) => {
          const ok = !!summary.data?.available?.[s.key];
          const on = picked.has(s.key);
          const n = Number(summary.data?.counts?.[s.key] ?? 0);
          return (
            <Pressable
              key={s.key}
              onPress={() => toggle(s.key)}
              disabled={!ok || busy}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on, disabled: !ok }}
              style={[styles.row, !ok && { opacity: 0.5 }]}
            >
              <Feather name={on ? "check-square" : "square"} size={20} color={on ? palette.brand : palette.muted} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: fontWeight.medium, color: palette.ink }}>{s.label}</Text>
                <Text variant="secondary">{ok ? `${s.lead ?? ""}${n} ${n === 1 ? s.noun[0] : s.noun[1]}` : "Not available for your role"}</Text>
              </View>
            </Pressable>
          );
        })
      )}
      <Button
        label="Download PDF"
        full
        loading={busy}
        disabled={busy || summary.isLoading}
        icon={<Feather name="download" size={15} color={palette.white} />}
        onPress={download}
        style={{ marginTop: spacing.md }}
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", paddingVertical: spacing.lg },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 52, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.lineSoft },
});
