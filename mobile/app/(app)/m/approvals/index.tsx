/**
 * Approvals — one inbox for what waits on me: expense claims, leave and task
 * sign-offs. Approve / Reject in place; a task opens for a reject with a note.
 */
import React from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { Screen } from "../../../../src/components/ui/Screen";
import { ScreenHeader } from "../../../../src/components/ui/ScreenHeader";
import { Card } from "../../../../src/components/ui/Card";
import { Text } from "../../../../src/components/ui/Text";
import { Skeleton } from "../../../../src/components/ui/Skeleton";
import { Segmented } from "../../../../src/components/ui/Segmented";
import { EmptyState } from "../../../../src/components/states";
import { toast } from "../../../../src/lib/toast";
import { inrFull, initials, timeAgo } from "../../../../src/lib/format";
import { useApprovals, useDecide, type ApprovalItem, type ApprovalKind } from "../../../../src/features/approvals/api";
import { palette, spacing, radius, fontWeight } from "../../../../src/theme/tokens";
import { toneColors, type Tone } from "../../../../src/theme";

const LOOK: Record<ApprovalKind, { icon: React.ComponentProps<typeof Feather>["name"]; tone: Tone; label: string }> = {
  claim: { icon: "credit-card", tone: "warning", label: "Claims" },
  leave: { icon: "sun", tone: "info", label: "Leave" },
  task: { icon: "check-square", tone: "violet", label: "Tasks" },
};

export default function Approvals() {
  const router = useRouter();
  const q = useApprovals();
  const decide = useDecide();
  const [filter, setFilter] = React.useState<"all" | ApprovalKind>("all");
  const [busy, setBusy] = React.useState<string | null>(null);
  const items = q.data?.items ?? [];
  const shown = filter === "all" ? items : items.filter((i) => i.kind === filter);
  const count = (k: ApprovalKind) => items.filter((i) => i.kind === k).length;

  const act = (it: ApprovalItem, approve: boolean) => {
    setBusy(`${it.kind}:${it.id}`);
    decide.mutate({ kind: it.kind, id: it.id, approve }, {
      onSuccess: () => toast.success(approve ? "Approved" : "Rejected"),
      onError: (e: any) => toast.error(e?.message ?? "Couldn't save"),
      onSettled: () => setBusy(null),
    });
  };

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title="Approvals" subtitle={q.data ? `${items.length} waiting` : undefined} />
      <Screen scroll padded onRefresh={() => q.refetch()} refreshing={q.isRefetching} contentStyle={{ paddingTop: spacing.lg, paddingBottom: spacing["3xl"] }}>
        {items.length ? (
          <Segmented
            options={[{ key: "all", label: `All ${items.length}` }, ...(["claim", "leave", "task"] as ApprovalKind[]).filter((k) => count(k)).map((k) => ({ key: k, label: `${LOOK[k].label} ${count(k)}` }))]}
            value={filter}
            onChange={(v) => setFilter(v as any)}
          />
        ) : null}

        {q.isLoading ? (
          <Card style={{ marginTop: spacing.lg }}><Skeleton width="60%" height={14} /><Skeleton width="40%" height={12} style={{ marginTop: 8 }} /></Card>
        ) : q.isError ? (
          <EmptyState icon="alert-circle" title="Couldn't load approvals" actionLabel="Try again" onAction={() => q.refetch()} />
        ) : shown.length === 0 ? (
          <EmptyState icon="check-circle" title="Nothing waiting on you" />
        ) : (
          shown.map((it) => {
            const look = LOOK[it.kind];
            const tc = toneColors(look.tone);
            const key = `${it.kind}:${it.id}`;
            return (
              <Card key={key} flat style={{ ...styles.card, borderLeftColor: tc.fg }}>
                <Pressable
                  accessibilityRole={it.kind === "task" ? "link" : undefined}
                  disabled={it.kind !== "task"}
                  onPress={() => router.push(`/m/tasks/${it.id}` as any)}
                  style={styles.top}
                >
                  <View style={[styles.avatar, { backgroundColor: tc.bg }]}>
                    <Text style={{ color: tc.fg, fontWeight: fontWeight.bold, fontSize: 13 }}>{initials(it.who ?? "?")}</Text>
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Feather name={look.icon} size={13} color={tc.fg} />
                      <Text numberOfLines={1} style={{ fontWeight: fontWeight.semibold, flex: 1 }}>{it.title}</Text>
                      {it.amount != null && Number.isFinite(it.amount) ? <Text style={{ fontWeight: fontWeight.bold }}>{inrFull(it.amount)}</Text> : null}
                    </View>
                    <Text variant="caption" tone="muted" numberOfLines={2}>{[it.who, it.detail].filter(Boolean).join(" · ")}</Text>
                    {it.at ? <Text variant="caption" tone="faint">{timeAgo(it.at)}</Text> : null}
                  </View>
                </Pressable>
                <View style={styles.actions}>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Reject ${it.title}`} disabled={busy === key} onPress={() => act(it, false)} style={[styles.btn, { backgroundColor: toneColors("danger").bg }]}>
                    <Feather name="x" size={15} color={toneColors("danger").fg} />
                    <Text style={{ color: toneColors("danger").fg, fontWeight: fontWeight.semibold }}>Reject</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Approve ${it.title}`} disabled={busy === key} onPress={() => act(it, true)} style={[styles.btn, { backgroundColor: toneColors("success").fg }, busy === key && { opacity: 0.6 }]}>
                    <Feather name="check" size={15} color={palette.white} />
                    <Text style={{ color: palette.white, fontWeight: fontWeight.bold }}>{busy === key ? "Saving…" : "Approve"}</Text>
                  </Pressable>
                </View>
              </Card>
            );
          })
        )}
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: spacing.md, borderLeftWidth: 3, padding: spacing.md },
  top: { flexDirection: "row", gap: spacing.md, alignItems: "flex-start" },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  actions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md },
  btn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 40, borderRadius: radius.pill },
});
