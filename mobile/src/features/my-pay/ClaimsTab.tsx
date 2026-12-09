/**
 * My pay → Expense claims: your own claims (withdraw one still waiting) and
 * "Claim an expense". Approved claims are repaid with the next salary.
 */

import React from "react";
import { View, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Screen } from "../../components/ui/Screen";
import { Card } from "../../components/ui/Card";
import { Text } from "../../components/ui/Text";
import { Button } from "../../components/ui/Button";
import { StatusPill } from "../../components/ui/StatusPill";
import { Skeleton } from "../../components/ui/Skeleton";
import { FAB } from "../../components/ui/FAB";
import { ErrorState } from "../../components/states";
import { confirmDelete } from "../../lib/confirm";
import { toast } from "../../lib/toast";
import { errorMessage } from "../../lib/errors";
import { palette, spacing, fontWeight } from "../../theme/tokens";
import { useMyClaims, useWithdrawClaim, isMissingEndpoint, type ClaimRow } from "./api";
import { rupees, dayLabel } from "./format";
import { CLAIM_STATUS, claimCategoryLabel } from "./labels";

export function ClaimsTab() {
  const router = useRouter();
  const { data, isLoading, isError, error, refetch, isRefetching } = useMyClaims();
  const withdraw = useWithdrawClaim();
  const rows = data?.claims ?? [];

  const onWithdraw = (r: ClaimRow) =>
    confirmDelete({ title: "Withdraw this claim?", message: `${claimCategoryLabel(r.category)}, ${rupees(r.amount)}.`, confirmLabel: "Withdraw" }, () =>
      withdraw.mutate(r.id, {
        onSuccess: () => toast.success("Withdrawn."),
        onError: (e) => toast.error(errorMessage(e)),
      })
    );

  let body: React.ReactNode;
  if (isError && !data) {
    // An older CRM build can take a claim but cannot list them yet.
    body = isMissingEndpoint(error)
      ? <Text variant="body" tone="muted" center style={{ marginTop: spacing["2xl"] }}>Your claims list shows here after the CRM's next update.</Text>
      : <ErrorState message={(error as Error)?.message} onRetry={refetch} />;
  } else if (isLoading || !data) {
    body = <View style={{ gap: spacing.sm }}><Skeleton width="100%" height={64} /><Skeleton width="100%" height={64} /></View>;
  } else if (rows.length === 0) {
    body = <Text variant="body" tone="muted" center style={{ marginTop: spacing["2xl"] }}>No claims yet. Approved claims are repaid with your next salary, tax-free.</Text>;
  } else {
    body = (
      <Card flat style={{ padding: 0, overflow: "hidden" }}>
        {rows.map((r, i) => {
          const st = CLAIM_STATUS[r.status];
          const detail = [r.description, r.billNumber ? `Bill ${r.billNumber}` : null].filter(Boolean).join(" · ");
          return (
            <View key={r.id} style={[styles.row, i < rows.length - 1 && styles.divider]}>
              <View style={{ flexDirection: "row", gap: spacing.md }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="body" style={{ color: palette.ink, fontWeight: fontWeight.medium }}>{claimCategoryLabel(r.category)}</Text>
                  <Text variant="secondary">{dayLabel(r.claimDate)}{r.inRun ? ` · Paid in ${r.inRun}` : ""}</Text>
                  {detail ? <Text variant="caption" tone="muted" numberOfLines={2}>{detail}</Text> : null}
                  {r.decisionNote ? <Text variant="caption" tone="muted">Note: {r.decisionNote}</Text> : null}
                </View>
                <Text variant="subtitle" style={{ fontVariant: ["tabular-nums"] }}>{rupees(r.amount)}</Text>
              </View>
              <View style={styles.foot}>
                <StatusPill size="sm" label={st?.label ?? r.status} tone={st?.tone ?? "neutral"} />
                {r.status === "submitted" ? (
                  <Button label="Withdraw" variant="ghost" size="sm" disabled={withdraw.isPending} onPress={() => onWithdraw(r)} />
                ) : null}
              </View>
            </View>
          );
        })}
      </Card>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Screen scroll padded onRefresh={refetch} refreshing={isRefetching} contentStyle={{ paddingTop: spacing.lg, paddingBottom: 120 }}>
        {body}
      </Screen>
      <FAB icon="plus" label="Claim an expense" onPress={() => router.push("/m/my-pay/new-claim" as any)} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingVertical: spacing.md, paddingHorizontal: spacing.lg, gap: spacing.sm },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
  foot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 38 },
});
