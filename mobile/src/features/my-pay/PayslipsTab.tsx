/**
 * My pay → Payslips: each approved / paid month (tap for the payslip), then
 * incentives and loans — the web My pay page, as a list.
 */

import { SectionHeading } from "../../components/ui/SectionHeading";
import React from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { Screen } from "../../components/ui/Screen";
import { Card } from "../../components/ui/Card";
import { Text } from "../../components/ui/Text";
import { StatusPill } from "../../components/ui/StatusPill";
import { Skeleton } from "../../components/ui/Skeleton";
import { EmptyState, ErrorState } from "../../components/states";
import { palette, spacing, fontWeight } from "../../theme/tokens";
import { useMyPay, type IncentiveRow } from "./api";
import { monthName, rupees } from "./format";
import { INCENTIVE_STATUS, LOAN_STATUS } from "./labels";

const periodOf = (i: IncentiveRow) =>
  i.periodStart.slice(0, 7) === i.periodEnd.slice(0, 7) ? monthName(i.periodStart) : `${monthName(i.periodStart)} – ${monthName(i.periodEnd)}`;

export function PayslipsTab() {
  const router = useRouter();
  const { data, isLoading, isError, error, refetch, isRefetching } = useMyPay();

  if (isError && !data) return <ErrorState message={(error as Error)?.message} onRetry={refetch} />;
  if (isLoading || !data) {
    return (
      <View style={{ padding: spacing.lg, gap: spacing.sm }}>
        <Skeleton width="100%" height={60} /><Skeleton width="100%" height={60} /><Skeleton width="100%" height={60} />
      </View>
    );
  }

  const { payslips, incentives, loans } = data;
  return (
    <Screen scroll padded edges={{ top: false }} onRefresh={refetch} refreshing={isRefetching} contentStyle={{ paddingTop: spacing.lg, paddingBottom: spacing["3xl"] }}>
      {payslips.length === 0 ? (
        <EmptyState icon="file-text" title="No payslips yet" message="Your payslip appears here once your firm approves the month's payroll." />
      ) : (
        <Card flat style={{ padding: 0, overflow: "hidden" }}>
          {payslips.map((s, i) => (
            <Pressable
              key={s.runId}
              accessibilityRole="button"
              accessibilityLabel={`${monthName(s.period)}, net ${rupees(s.net)}`}
              onPress={() => router.push(`/m/my-pay/${s.runId}` as any)}
              style={({ pressed }) => [styles.row, i < payslips.length - 1 && styles.divider, pressed && { backgroundColor: palette.surfaceSunken }]}
            >
              <View style={{ flex: 1 }}>
                <Text variant="subtitle">{monthName(s.period)}</Text>
                <Text variant="secondary">{s.onHold ? "On hold" : s.status === "paid" ? "Paid" : "Approved"} · Gross {rupees(s.gross)}</Text>
              </View>
              <Text variant="subtitle" style={{ fontVariant: ["tabular-nums"] }}>{rupees(s.net)}</Text>
              <Feather name="chevron-right" size={16} color={palette.faint} />
            </Pressable>
          ))}
        </Card>
      )}

      {incentives.length > 0 ? (
        <View style={styles.section}>
          <SectionHeading text="Incentives" icon="award" tone="success" />
          <Card flat style={{ padding: 0, overflow: "hidden" }}>
            {incentives.map((r, i) => {
              const st = INCENTIVE_STATUS[r.status];
              return (
                <View key={r.id} style={[styles.row, i < incentives.length - 1 && styles.divider]}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="body" style={{ color: palette.ink, fontWeight: fontWeight.medium }}>{r.plan}</Text>
                    <Text variant="secondary">{periodOf(r)}</Text>
                    {r.summary ? <Text variant="caption" tone="muted">{r.summary}</Text> : null}
                    <View style={{ alignSelf: "flex-start", marginTop: 2 }}>
                      <StatusPill size="sm" label={r.status === "calculated" ? "Being reviewed" : st?.label ?? r.status} tone={st?.tone ?? "neutral"} />
                    </View>
                  </View>
                  <Text variant="subtitle" style={{ fontVariant: ["tabular-nums"] }}>{rupees(r.amount)}</Text>
                </View>
              );
            })}
          </Card>
        </View>
      ) : null}

      {loans.length > 0 ? (
        <View style={styles.section}>
          <SectionHeading text="Loans and advances" icon="credit-card" tone="info" />
          <Card flat style={{ padding: 0, overflow: "hidden" }}>
            {loans.map((l, i) => {
              const st = LOAN_STATUS[l.status];
              return (
                <View key={l.id} style={[styles.row, i < loans.length - 1 && styles.divider]}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="body" style={{ color: palette.ink, fontWeight: fontWeight.medium }}>{l.kind === "advance" ? "Salary advance" : "Loan"} of {rupees(l.principal)}</Text>
                    <Text variant="secondary">{rupees(l.emi)} a month</Text>
                    <View style={{ alignSelf: "flex-start", marginTop: 2 }}>
                      <StatusPill size="sm" label={st?.label ?? l.status} tone={st?.tone ?? "neutral"} />
                    </View>
                  </View>
                  <View style={{ alignItems: "flex-end" }}>
                    <Text variant="caption" tone="muted">Balance</Text>
                    <Text variant="subtitle" style={{ fontVariant: ["tabular-nums"] }}>{rupees(l.balance)}</Text>
                  </View>
                </View>
              );
            })}
          </Card>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.lg, minHeight: 56 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
  section: { marginTop: spacing.xl },
  sectionTitle: { letterSpacing: 0.6, marginBottom: spacing.sm },
});
