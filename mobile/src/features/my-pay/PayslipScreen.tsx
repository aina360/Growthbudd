/**
 * One payslip — the web's printed payslip as a phone screen: paid days, the
 * earnings and deductions (each line with its reason), net pay and what the
 * firm pays on top. Every figure is the run's frozen calculation, read from
 * GET /api/me/pay/payslips/:runId. The CRM has no payslip PDF (the web prints
 * the page), so there is nothing to download here.
 */

import { SectionHeading } from "../../components/ui/SectionHeading";
import React from "react";
import { View, StyleSheet } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { Screen } from "../../components/ui/Screen";
import { Card } from "../../components/ui/Card";
import { Text } from "../../components/ui/Text";
import { Skeleton } from "../../components/ui/Skeleton";
import { ErrorState } from "../../components/states";
import { palette, spacing, radius, fontWeight } from "../../theme/tokens";
import { usePayslip, type PayLine } from "./api";
import { monthName, rupees } from "./format";
import { num } from "../../lib/format";

export function PayslipScreen() {
  const { runId } = useLocalSearchParams<{ runId: string }>();
  const { data, isLoading, isError, error, refetch, isRefetching } = usePayslip(runId);

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title={data ? monthName(data.period) : "Payslip"} subtitle={data?.firm || undefined} />
      {isError && !data ? (
        <ErrorState message={(error as Error)?.message} onRetry={refetch} />
      ) : isLoading || !data ? (
        <View style={{ padding: spacing.lg, gap: spacing.sm }}><Skeleton width="100%" height={80} /><Skeleton width="100%" height={200} /></View>
      ) : (
        <Screen scroll padded onRefresh={refetch} refreshing={isRefetching} contentStyle={{ paddingTop: spacing.lg, paddingBottom: spacing["3xl"], gap: spacing.lg }}>
          <View>
            <Text variant="subtitle">{data.employee.name}</Text>
            {[data.employee.employeeCode, data.employee.department, data.employee.workState].some(Boolean) ? (
              <Text variant="secondary">{[data.employee.employeeCode, data.employee.department, data.employee.workState].filter(Boolean).join(" · ")}</Text>
            ) : null}
          </View>

          <View style={styles.tiles}>
            <Tile label="Paid days" value={data.payableDays == null ? "—" : `${num(data.payableDays)} of ${num(data.baseDays)}`} />
            <Tile label="Days without pay" value={num(data.lopDays)} />
          </View>

          <Section title="Earnings" lines={data.earnings} totalLabel="Gross pay" total={data.gross} />
          <Section title="Deductions" lines={data.deductions} totalLabel="Total deductions" total={data.totalDeductions} />

          <View style={styles.net} accessible accessibilityLabel={`Net pay ${rupees(data.net)}`}>
            <Text variant="subtitle">Net pay</Text>
            <Text variant="title" style={{ fontVariant: ["tabular-nums"] }}>{rupees(data.net)}</Text>
          </View>

          {data.employer.length > 0 ? <Section title="Paid by the firm on top of your salary" lines={data.employer} /> : null}
        </Screen>
      )}
    </View>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.tile}>
      <Text variant="caption" tone="muted">{label}</Text>
      <Text variant="subtitle" style={{ fontVariant: ["tabular-nums"] }}>{value}</Text>
    </View>
  );
}

function Section({ title, lines, totalLabel, total }: { title: string; lines: PayLine[]; totalLabel?: string; total?: number }) {
  return (
    <View>
      <SectionHeading text={title} />
      <Card flat style={{ padding: 0, overflow: "hidden" }}>
        {lines.map((l, i) => (
          <View key={`${l.code}-${i}`} style={[styles.line, i < lines.length - 1 && styles.divider]}>
            <View style={{ flex: 1 }}>
              <Text variant="body" style={{ color: palette.ink }}>{l.label}</Text>
              {l.why ? <Text variant="caption" tone="muted" style={{ marginTop: 2 }}>{l.why}</Text> : null}
            </View>
            <Text variant="body" style={{ color: palette.ink, fontVariant: ["tabular-nums"] }}>{rupees(l.amount)}</Text>
          </View>
        ))}
        {totalLabel ? (
          <View style={[styles.line, styles.total]}>
            <Text variant="body" style={{ flex: 1, color: palette.ink, fontWeight: fontWeight.semibold }}>{totalLabel}</Text>
            <Text variant="body" style={{ color: palette.ink, fontWeight: fontWeight.semibold, fontVariant: ["tabular-nums"] }}>{rupees(total)}</Text>
          </View>
        ) : null}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: "row", gap: spacing.sm },
  tile: { flex: 1, backgroundColor: palette.surfaceSunken, borderRadius: radius.md, padding: spacing.md, gap: 2 },
  sectionTitle: { letterSpacing: 0.6, marginBottom: spacing.sm },
  line: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.lg },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
  total: { borderTopWidth: 1, borderTopColor: palette.line, backgroundColor: palette.surfaceSunken },
  net: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1, borderColor: palette.line, borderRadius: radius.md, padding: spacing.lg, backgroundColor: palette.surface },
});
