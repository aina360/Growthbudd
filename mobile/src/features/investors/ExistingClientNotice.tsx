/**
 * Add client's answer to "this PAN is already a client" on Save — the web's
 * new-client form (src/app/dashboard/investors/new): POST /api/investors
 * refuses a PAN already in the CRM with 409 + `existing: { id, name, state }`
 * (lib/investors/client-return.ts) and the person brings that client back
 * instead of typing them in again:
 *
 *   trash   → Restore client (POST /api/investors/[id]/restore) and open it
 *   exited  → Reactivate client (PATCH status active) and open it
 *   active  → Open <name>
 *
 * A client outside the viewer's book comes back with no id: the message only.
 * Restoring needs the same `investor.delete` capability that put the client in
 * the Trash, so the button shows only to someone who holds it.
 */

import React, { useState } from "react";
import { View, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { Feather } from "@expo/vector-icons";
import { Text } from "../../components/ui/Text";
import { Button } from "../../components/ui/Button";
import { api } from "../../api/client";
import { useMe, hasCap } from "../../api/me";
import { toast } from "../../lib/toast";
import { palette, radius, spacing } from "../../theme/tokens";
import type { ExistingClient } from "./client-form";

export function ExistingClientNotice({ existing, message }: { existing: ExistingClient; message: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  const caps = useMe().data?.capabilities;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const name = existing.name ?? "client";
  const open = () => router.replace(`/m/investors/${existing.id}` as any);

  const bringBack = async () => {
    if (busy || !existing.id) return;
    setBusy(true);
    setErr(null);
    try {
      if (existing.state === "trash") await api.post(`/api/investors/${existing.id}/restore`, {});
      else await api.patch(`/api/investors/${existing.id}`, { status: "active" });
      qc.invalidateQueries({ queryKey: ["investors"] });
      qc.invalidateQueries({ queryKey: ["investor-kpis"] });
      qc.invalidateQueries({ queryKey: ["investor-full", existing.id] });
      toast.success(existing.state === "trash" ? `${name} restored` : `${name} is Active again`);
      open();
    } catch (e: any) {
      setErr(e?.message ?? "That didn't go through.");
    } finally {
      setBusy(false);
    }
  };

  const canBringBack = !!existing.id && (existing.state === "exited" || (existing.state === "trash" && hasCap(caps, "investor.delete")));

  return (
    <View style={styles.box} accessibilityRole="alert">
      <View style={{ flexDirection: "row", gap: spacing.sm, alignItems: "flex-start" }}>
        <Feather name="alert-circle" size={15} color={palette.warning} style={{ marginTop: 2 }} />
        <Text variant="secondary" style={{ flex: 1, color: palette.ink }}>{message}</Text>
      </View>
      {err ? <Text variant="caption" tone="danger" style={{ marginTop: spacing.xs }}>{err}</Text> : null}
      {existing.id ? (
        <View style={styles.actions}>
          {canBringBack ? (
            <Button label={existing.state === "trash" ? `Restore ${name}` : "Reactivate client"} size="sm" loading={busy} onPress={bringBack} />
          ) : null}
          {existing.state !== "trash" ? <Button label={`Open ${name}`} size="sm" variant="secondary" onPress={open} /> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: spacing.md, borderWidth: 1, borderColor: palette.warning + "66", backgroundColor: palette.warning + "10", borderRadius: radius.md, padding: spacing.md },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
});
