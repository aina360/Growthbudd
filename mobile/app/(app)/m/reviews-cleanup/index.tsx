/**
 * Overdue reviews — clear a backlog by giving every overdue client review a
 * fresh date, spread over the next 4, 8 or 12 weeks (biggest clients first).
 * Owner = firm, branch head = branch. Nothing is closed; the reviews still
 * happen, on a plan, and only what falls overdue after that needs attention.
 */
import React from "react";
import { View, Alert } from "react-native";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Screen } from "../../../../src/components/ui/Screen";
import { ScreenHeader } from "../../../../src/components/ui/ScreenHeader";
import { Card } from "../../../../src/components/ui/Card";
import { Text } from "../../../../src/components/ui/Text";
import { Button } from "../../../../src/components/ui/Button";
import { Segmented } from "../../../../src/components/ui/Segmented";
import { StatusHero } from "../../../../src/components/ui/StatusHero";
import { Skeleton } from "../../../../src/components/ui/Skeleton";
import { EmptyState } from "../../../../src/components/states";
import { api } from "../../../../src/api/client";
import { toast } from "../../../../src/lib/toast";
import { fmtDate } from "../../../../src/lib/format";
import { palette, spacing } from "../../../../src/theme/tokens";

type Weeks = "4" | "8" | "12";

export default function ReviewsCleanup() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["reviews-cleanup"], queryFn: () => api.get<any>("/api/mobile/reviews-cleanup") });
  const [weeks, setWeeks] = React.useState<Weeks>("8");
  const run = useMutation({
    mutationFn: () => api.post<any>("/api/mobile/reviews-cleanup", { weeks: Number(weeks) }),
    onSuccess: (r) => {
      toast.success(`${r?.rescheduled ?? 0} reviews spread over ${weeks} weeks`);
      qc.invalidateQueries({ queryKey: ["reviews-cleanup"] });
      qc.invalidateQueries({ queryKey: ["dashboard-home"] });
      qc.invalidateQueries({ queryKey: ["command-center"] });
    },
    onError: (e: any) => toast.error(e?.message ?? "Couldn't reschedule"),
  });
  const d = q.data;
  const n = Number(d?.overdue) || 0;

  const confirm = () => Alert.alert(
    `Reschedule ${n} reviews?`,
    `Each overdue review gets a new date over the next ${weeks} weeks, largest clients first. Weekends move to Monday.`,
    [{ text: "Cancel", style: "cancel" }, { text: "Reschedule", onPress: () => run.mutate() }],
  );

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title="Overdue reviews" subtitle={d?.scope === "branch" ? "Your branch" : d ? "Firm" : undefined} />
      <Screen scroll padded onRefresh={() => q.refetch()} refreshing={q.isRefetching} contentStyle={{ paddingTop: spacing.lg, paddingBottom: spacing["3xl"] }}>
        {q.isLoading ? (
          <Card><Skeleton width="50%" height={14} /><Skeleton width="30%" height={28} style={{ marginTop: 8 }} /></Card>
        ) : q.isError ? (
          <EmptyState icon="lock" title="For owners and branch heads" />
        ) : n === 0 ? (
          <EmptyState icon="check-circle" title="No overdue reviews" />
        ) : (
          <>
            <StatusHero
              label="Reviews overdue"
              value={String(n)}
              sub={[d?.newThisWeek ? `${d.newThisWeek} new this week` : "none new this week", d?.oldest ? `oldest ${fmtDate(d.oldest)}` : null].filter(Boolean).join(" · ")}
              tone="warning"
              icon="calendar"
            />
            <Card style={{ marginTop: spacing.lg }}>
              <Text variant="subtitle">Spread them over</Text>
              <View style={{ marginTop: spacing.md }}>
                <Segmented<Weeks> options={[{ key: "4", label: "4 weeks" }, { key: "8", label: "8 weeks" }, { key: "12", label: "12 weeks" }]} value={weeks} onChange={setWeeks} />
              </View>
              <Text variant="caption" tone="muted" style={{ marginTop: spacing.sm }}>
                About {Math.max(1, Math.ceil(n / (Number(weeks) * 5)))} a working day.
              </Text>
              <Button label={`Reschedule ${n}`} full loading={run.isPending} onPress={confirm} style={{ marginTop: spacing.lg }} />
            </Card>
          </>
        )}
      </Screen>
    </View>
  );
}
