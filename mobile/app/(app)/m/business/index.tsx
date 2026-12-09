/**
 * Business Dashboard — the owner/manager view of the firm's business health.
 * Headline KPIs → this month's business (net sales + SIP health) → AUM
 * composition (asset class / AMC / direct-plan) → business by product → RM
 * leaderboard. Firm-wide for managers, own-book for RMs (the endpoints scope
 * themselves). Numbers that need transaction/entry data show empty states in a
 * fresh book rather than a misleading zero-tile.
 */

import { SectionHeading } from "../../../../src/components/ui/SectionHeading";
import React from "react";
import { View, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { Screen } from "../../../../src/components/ui/Screen";
import { Card } from "../../../../src/components/ui/Card";
import { Text } from "../../../../src/components/ui/Text";
import { Skeleton } from "../../../../src/components/ui/Skeleton";
import { ScreenHeader } from "../../../../src/components/ui/ScreenHeader";
import {
  useBusinessKpis, useNetSales, useSipHealth, usePortfolioIntel,
  currentPeriod, num, type PiSlice,
} from "../../../../src/features/business/api";
import { type Kpi } from "../../../../src/features/dashboard/api";
import { inr, monthLabel, num as num0 } from "../../../../src/lib/format";
import { ApiError } from "../../../../src/api/client";
import { spacing, palette, radius, fontWeight } from "../../../../src/theme/tokens";
import { toneColors, type Tone } from "../../../../src/theme";
import { GradientFill, shade } from "../../../../src/components/ui/Gradient";
import { useBrand } from "../../../../src/theme/brand";

const CLASS_COLORS = ["#2563EB", "#7C3AED", "#16A34A", "#D97706", "#DC2626", "#0EA5E9", "#DB2777", "#64748B"];

/** Money that moved: green only when it is positive, red when negative, grey at
 *  nothing — "₹0 net" is not an achievement. */
const signTone = (n: number): Tone => (n > 0 ? "success" : n < 0 ? "danger" : "neutral");
/** Why a report card has no figures — never print ₹0 for "couldn't load". */
const whyMissing = (e: unknown) =>
  e instanceof ApiError && e.status === 403 ? "Business reports need the Reports permission." : "Couldn't load this — pull to refresh.";

export default function BusinessDashboard() {
  const { brand } = useBrand();
  const period = React.useMemo(() => currentPeriod(), []);
  const kpis = useBusinessKpis();
  const netSales = useNetSales(period);
  const sip = useSipHealth(period);
  const pi = usePortfolioIntel();

  const refetch = () => { kpis.refetch(); netSales.refetch(); sip.refetch(); pi.refetch(); };
  const refreshing = kpis.isRefetching || netSales.isRefetching || sip.isRefetching || pi.isRefetching;

  const byKey = (k: string): Kpi | undefined => kpis.data?.kpis?.find((x) => x.key === k);
  const fmtKpi = (k?: Kpi) => (!k || k.value == null ? "—" : k.format === "inr" ? inr(k.value) : num0(k.value));
  const kpiScope = kpis.data?.scope;
  const scope = kpiScope === "me" ? "Your book" : kpiScope === "branch" ? "Your branch" : kpiScope === "firm" ? "Firm-wide" : undefined;

  const ns = netSales.data?.total;
  const sh = sip.data;
  const periodLabel = monthLabel(period);
  // Net sales + SIP health are the firm's booked business (Business Entries) —
  // not scoped to a book, so say so when the tiles above are a book or branch.
  const firmOnly = kpiScope && kpiScope !== "firm" ? " · FIRM-WIDE" : "";
  // A month with no entries at all has no business figure ("—"), not ₹0.
  const noEntries = !!ns && num(ns.gross) === 0 && num(ns.redemption) === 0;
  const money = (v: unknown) => (noEntries ? "—" : inr(num(v)));

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title="Business" subtitle={scope} />
      <Screen scroll padded onRefresh={refetch} refreshing={refreshing} contentStyle={{ paddingTop: spacing.lg, paddingBottom: spacing["3xl"] }}>
        {/* Headline KPIs */}
        {kpis.isLoading ? (
          <Card><Skeleton width="40%" height={14} /><Skeleton width="60%" height={30} style={{ marginTop: 8 }} /></Card>
        ) : (
          // The book in the firm's colour — the same hero as Home and the client page.
          <View style={styles.heroCard}>
            <GradientFill from={brand} to={shade(brand, -0.35)} />
            <View style={[styles.blob, { width: 150, height: 150, right: -45, top: -55 }]} pointerEvents="none" />
            <Text variant="caption" style={{ color: "rgba(255,255,255,0.82)", fontWeight: fontWeight.semibold, letterSpacing: 0.5 }}>TOTAL AUM</Text>
            <Text style={[styles.hero, { color: palette.white }]}>{fmtKpi(byKey("aum"))}</Text>
            <View style={styles.heroTiles}>
              <Kpi label="Clients" value={fmtKpi(byKey("clients"))} />
              <Kpi label="Monthly SIP" value={fmtKpi(byKey("sipBook"))} />
              <Kpi label="Open Leads" value={fmtKpi(byKey("leadsOpen"))} />
            </View>
          </View>
        )}

        {/* This month's business */}
        <SectionLabel icon="bar-chart-2" text={`BUSINESS · ${periodLabel.toUpperCase()}${firmOnly}`} />
        <Card>
          {netSales.isLoading || sip.isLoading ? (
            <Skeleton width="100%" height={60} />
          ) : netSales.isError && sip.isError ? (
            <EmptyRow icon="lock" text={whyMissing(netSales.error)} />
          ) : (
            <>
              {ns ? (
                <View style={styles.threeUp}>
                  <Big label="Gross" value={money(ns.gross)} tone="neutral" />
                  <Big label="Redemption" value={money(ns.redemption)} tone={noEntries || num(ns.redemption) === 0 ? "neutral" : "warning"} />
                  <Big label="Net business" value={money(ns.net)} tone={noEntries ? "neutral" : signTone(num(ns.net))} />
                </View>
              ) : <EmptyRow icon="bar-chart-2" text={whyMissing(netSales.error)} />}
              {sh ? (
                <View style={styles.sipRow}>
                  <Mini label="Net SIP" value={inr(num(sh.netSip))} tone={signTone(num(sh.netSip))} />
                  <Mini label="Fresh SIP" value={`${inr(num(sh.fresh?.amount))} · ${num(sh.fresh?.count)}`} />
                  <Mini label="Bounced" value={String(num(sh.bounced?.count))} tone={num(sh.bounced?.count) > 0 ? "danger" : "neutral"} />
                </View>
              ) : null}
              {noEntries ? (
                <Text variant="caption" tone="faint" style={{ marginTop: spacing.sm }}>No business booked in this period yet.</Text>
              ) : null}
            </>
          )}
        </Card>

        {/* AUM composition */}
        <SectionLabel icon="pie-chart" text="AUM COMPOSITION" />
        <Card>
          {pi.isLoading ? (
            <Skeleton width="100%" height={80} />
          ) : pi.isError ? (
            <EmptyRow icon="pie-chart" text={whyMissing(pi.error)} />
          ) : num(pi.data?.totalAum) === 0 || (pi.data?.byClass?.length ?? 0) === 0 ? (
            <EmptyRow icon="pie-chart" text="Asset-class mix appears once folio holdings are imported." />
          ) : (
            <>
              {(pi.data?.byClass ?? []).slice(0, 6).map((c, i) => <Bar key={`${c.label}-${i}`} slice={c} color={CLASS_COLORS[i % CLASS_COLORS.length]} />)}
              <View style={styles.piMeta}>
                <Mini label="Direct-plan" value={`${Math.round(num(pi.data?.directPlanPct))}%`} />
                <Mini label="Top AMC" value={pi.data?.byAmc?.[0]?.label ? `${pi.data.byAmc[0].label} · ${Math.round(num(pi.data.byAmc[0].pct))}%` : "—"} />
              </View>
              {(pi.data?.warnings ?? []).slice(0, 2).map((w, i) => (
                <View key={i} style={styles.warn}><Feather name="alert-triangle" size={13} color={toneColors("warning").fg} /><Text variant="caption" style={{ color: palette.ink, flex: 1 }}>{w.text}</Text></View>
              ))}
            </>
          )}
        </Card>

      </Screen>
    </View>
  );
}

// ── bits ──
function Kpi({ label, value }: { label: string; value: string }) {
  return <View style={styles.heroTile}><Text style={{ fontSize: 16, fontWeight: fontWeight.bold, color: palette.white }} numberOfLines={1}>{value}</Text><Text variant="caption" style={{ color: "rgba(255,255,255,0.8)" }} numberOfLines={1}>{label}</Text></View>;
}
function Big({ label, value, tone }: { label: string; value: string; tone: Tone }) {
  return <View style={{ flex: 1 }}><Text variant="caption" tone="muted" numberOfLines={1}>{label}</Text><Text style={{ fontSize: 15, fontWeight: fontWeight.bold, color: toneColors(tone).fg }} numberOfLines={1}>{value}</Text></View>;
}
function Mini({ label, value, tone }: { label: string; value: string; tone?: Tone }) {
  return <View style={{ flex: 1 }}><Text variant="caption" tone="faint" numberOfLines={1}>{label}</Text><Text variant="caption" style={{ fontWeight: fontWeight.semibold, color: tone ? toneColors(tone).fg : palette.ink }} numberOfLines={1}>{value}</Text></View>;
}
function Bar({ slice, color, showInr }: { slice: PiSlice; color: string; showInr?: boolean }) {
  return (
    <View style={{ marginBottom: spacing.md }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
        <Text variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>{slice.label}</Text>
        <Text variant="caption" style={{ fontWeight: fontWeight.semibold, color: palette.ink }}>{showInr ? inr(slice.value) : `${Math.round(slice.pct)}%`}</Text>
      </View>
      <View style={styles.track}><View style={[styles.fill, { width: `${Math.min(100, Math.max(2, slice.pct))}%`, backgroundColor: color }]} /></View>
    </View>
  );
}
function SectionLabel({ icon, text }: { icon: any; text: string }) {
  return <SectionHeading text={text} icon={icon} />;
}
function EmptyRow({ icon, text }: { icon: any; text: string }) {
  return <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md }}><Feather name={icon} size={18} color={palette.faint} /><Text variant="caption" tone="muted" style={{ flex: 1 }}>{text}</Text></View>;
}

const styles = StyleSheet.create({
  hero: { fontSize: 32, fontWeight: fontWeight.bold, letterSpacing: -0.5, marginTop: 4 },
  heroCard: { borderRadius: radius.lg + 4, overflow: "hidden", padding: spacing.lg },
  blob: { position: "absolute", borderRadius: 999, backgroundColor: "rgba(255,255,255,0.09)" },
  heroTiles: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.lg },
  heroTile: { flex: 1, backgroundColor: "rgba(255,255,255,0.14)", borderRadius: radius.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.sm },
  kpiRow: { flexDirection: "row", alignItems: "center", marginTop: spacing.lg, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
  vline: { width: StyleSheet.hairlineWidth, height: 28, backgroundColor: palette.line },
  threeUp: { flexDirection: "row", gap: spacing.md },
  sipRow: { flexDirection: "row", gap: spacing.md, marginTop: spacing.lg, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
  piMeta: { flexDirection: "row", gap: spacing.md, marginTop: spacing.sm, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
  warn: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.sm },
  track: { height: 8, borderRadius: 4, backgroundColor: palette.surfaceSunken, overflow: "hidden" },
  fill: { height: 8, borderRadius: 4 },
  rmRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.lg },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
  rank: { width: 26, height: 26, borderRadius: radius.pill, backgroundColor: palette.surfaceSunken, alignItems: "center", justifyContent: "center" },
});
