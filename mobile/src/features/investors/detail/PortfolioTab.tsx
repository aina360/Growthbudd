/**
 * Portfolio tab — live valuation + holdings, churn-risk scorecard, asset-class
 * allocation, SIP health, the transaction ledger, and cross-sell opportunities.
 */

import React from "react";
import { View, StyleSheet, Alert } from "react-native";
import { Text } from "../../../components/ui/Text";
import { palette, radius, spacing, fontWeight } from "../../../theme/tokens";
import { inr, fmtDate } from "../../../lib/format";
import { Section, FieldRow, AllocBar, Badge, Empty } from "./primitives";
import { ClientFixedDeposits } from "../../fixed-deposits/ClientFixedDeposits";
import { api } from "../../../api/client";
import { toast } from "../../../lib/toast";
import { valuationCards, pctText } from "../valuation-cards";
import { asArray, asObject, barPct, numOrNull, safeTitle, textOf } from "../safe";

const churnTone = (b?: string) => (b === "high" ? palette.danger : b === "medium" ? palette.warning : palette.success);
const num = (v: any) => numOrNull(v) ?? 0;
/** A null is not a zero: an amount the valuation could not work out (no NAV,
 *  an incomplete history) reads "—", never ₹0. */
const money = (v: any) => (v == null || v === "" || !Number.isFinite(Number(v)) ? "—" : inr(v));

// A processed switch / STP / SWP can be confirmed to the client by email (web
// TransactionLedger): POST record-email sends the vendor template about THIS
// record — its scheme, amount, folio and date — through the comms pipeline.
const EMAILABLE_TYPES = ["switch", "stp", "swp"];
const EMAILABLE_STATUSES = ["processed", "successful"];
function emailRecord(investorId: string, name: string, t: any) {
  Alert.alert(`Email ${name} about this ${safeTitle(t.type) || "transaction"}?`, `${textOf(t.schemeName) || "Scheme"}${t.amount ? ` · ${inr(t.amount)}` : ""}`, [
    { text: "Cancel", style: "cancel" },
    {
      text: "Send email",
      onPress: () => api.post<{ email?: string }>(`/api/investors/${investorId}/record-email`, { kind: "transaction", recordId: t.id })
        .then((r) => toast.success(r?.email ? `Emailed ${r.email}` : "Email sent"))
        .catch((e: any) => toast.error(e?.message ?? "The email was not sent")),
    },
  ]);
}

export function PortfolioTab({ d }: { d: any }) {
  const v = asObject(d.valuation);
  const exp = asObject(d.exposure);
  const sh = asObject(d.sipHealth);
  const tx = asArray(d.recentTransactions);
  const holdings = asArray(v.holdings);
  const churn = asObject(d.churn);
  const churnBand = textOf(churn.band) || undefined;
  const crossSell = asArray(d.crossSell);
  // Invested / Gain / XIRR: partial "≈" totals when a cost is unknown (the CRM's rule).
  const cards = valuationCards(v);
  const approxMoney = (c: { amount: number | null; approx: boolean }) => (c.amount == null ? "—" : `${c.approx ? "≈ " : ""}${inr(c.amount)}`);

  return (
    <View>
      {/* Valuation */}
      <Section title="Live portfolio value" icon="pie-chart" right={v.asOf ? <Text variant="caption" tone="faint">as of {fmtDate(v.asOf)}</Text> : undefined}>
        <View style={styles.valGrid}>
          <ValCell label="Current value" value={money(v.currentValue)} />
          <ValCell label="Invested" value={approxMoney(cards.invested)} sub={cards.invested.sub ?? undefined} />
          <ValCell label="Gain" value={approxMoney(cards.gain)} tone={cards.gain.amount == null || cards.gain.amount === 0 ? undefined : cards.gain.amount < 0 ? palette.danger : palette.success} sub={cards.gain.sub ?? undefined} />
          <ValCell label="XIRR" value={pctText(cards.xirr)} sub={cards.xirr.sub} />
        </View>
        {holdings.length > 0 ? (
          <View style={{ marginTop: spacing.sm }}>
            {holdings.slice(0, 10).map((h: any, i: number) => (
              <View key={i} style={styles.holding}>
                <View style={{ flex: 1 }}>
                  <Text variant="caption" style={{ fontWeight: fontWeight.medium }} numberOfLines={1}>{textOf(h.schemeName) || textOf(h.schemeCode) || "Scheme"}</Text>
                  <Text variant="caption" tone="faint" numberOfLines={1}>{textOf(h.amcName) || "—"}</Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text variant="caption" style={{ fontWeight: fontWeight.semibold }}>{money(h.currentValue)}</Text>
                  {numOrNull(h.gain) != null ? (
                    <Text variant="caption" style={{ color: num(h.gain) < 0 ? palette.danger : palette.success }}>{num(h.gain) >= 0 ? "+" : ""}{inr(h.gain)}</Text>
                  ) : null}
                </View>
              </View>
            ))}
            {holdings.length > 10 ? <Text variant="caption" tone="faint" style={{ marginTop: spacing.xs }}>+ {holdings.length - 10} more</Text> : null}
            {num(v.unpricedSchemes) > 0 ? <Text variant="caption" tone="warning" style={{ marginTop: spacing.xs }}>{num(v.unpricedSchemes)} scheme{num(v.unpricedSchemes) === 1 ? "" : "s"} couldn't be priced.</Text> : null}
          </View>
        ) : (
          <Text variant="caption" tone="muted" style={{ marginTop: spacing.sm }}>No priced holdings yet.</Text>
        )}
      </Section>

      {/* Churn */}
      <Section title="Churn risk" icon="alert-triangle" right={<Badge label={safeTitle(churnBand) || "—"} tone={churnTone(churnBand)} />}>
        <Text variant="caption" tone="muted">{textOf(churn.headline) || "No churn signals."}</Text>
        {asArray(churn.factors).slice(0, 4).map((f: any, i: number) => (
          <View key={i} style={styles.factor}>
            <View style={[styles.dot, { backgroundColor: churnTone(churnBand) }]} />
            <Text variant="caption" style={{ flex: 1 }}>{textOf(f.label, "Signal")}</Text>
            {numOrNull(f.points) != null ? <Text variant="caption" tone="faint">+{numOrNull(f.points)}</Text> : null}
          </View>
        ))}
      </Section>

      {/* Allocation */}
      <Section title="Portfolio allocation" icon="layers">
        {num(exp.classifiedPct) > 0 ? (
          <>
            <AllocBar label="Equity" pct={barPct(exp.equityPct)} value={numOrNull(exp.equity)} tone={palette.brand} />
            <AllocBar label="Defensive (debt/hybrid)" pct={numOrNull(exp.equityPct) != null ? 100 - barPct(exp.equityPct) : 0} value={numOrNull(exp.defensive)} tone={palette.info} />
            <Text variant="caption" tone="faint" style={{ marginTop: 2 }}>Classified {Math.round(barPct(exp.classifiedPct))}% of measured value.</Text>
          </>
        ) : (
          <Empty text="Not enough priced holdings to compute allocation." />
        )}
      </Section>

      {/* SIP health */}
      <Section title="SIP health" icon="repeat">
        <View style={styles.valGrid}>
          <ValCell label="Active SIPs" value={String(num(sh.activeSips))} />
          <ValCell label="Committed/mo" value={money(sh.monthlyCommitted)} />
          <ValCell label="Bounces (6mo)" value={String(num(sh.bounces6mo))} tone={num(sh.bounces6mo) > 0 ? palette.danger : undefined} />
          <ValCell label="Worst streak" value={String(num(sh.maxConsecutiveFailures))} tone={num(sh.maxConsecutiveFailures) > 0 ? palette.warning : undefined} />
        </View>
      </Section>

      {/* Transaction ledger */}
      <Section title="Transaction history" icon="list" right={<Text variant="caption" tone="faint">latest {Math.min(tx.length, 30)} of {numOrNull(d.txCount) ?? tx.length}</Text>}>
        {tx.length === 0 ? <Empty text="No transactions yet." /> : tx.slice(0, 30).map((t: any, idx: number) => (
          <View key={t.id ?? idx} style={styles.txRow}>
            <View style={{ flex: 1 }}>
              <Text variant="caption" style={{ fontWeight: fontWeight.medium }} numberOfLines={1}>{textOf(t.schemeName) || "—"}</Text>
              <Text variant="caption" tone="faint" numberOfLines={1}>{[safeTitle(t.type), fmtDate(t.orderDate ?? t.createdAt)].filter(Boolean).join(" · ") || "—"}</Text>
            </View>
            <View style={{ alignItems: "flex-end" }}>
              <Text variant="caption" style={{ fontWeight: fontWeight.semibold }}>{money(t.amount)}</Text>
              {safeTitle(t.status) ? <Text variant="caption" tone="faint">{safeTitle(t.status)}</Text> : null}
              {d.investor?.id && EMAILABLE_TYPES.includes(t.type) && EMAILABLE_STATUSES.includes(t.status) ? (
                <Text variant="caption" tone="brand" onPress={() => emailRecord(d.investor.id, d.investor.name, t)}>Email client</Text>
              ) : null}
            </View>
          </View>
        ))}
      </Section>

      {d.investor?.id ? <ClientFixedDeposits investorId={d.investor.id} name={d.investor.name} /> : null}

      {/* Cross-sell */}
      <Section title="Cross-sell / holdings" icon="shopping-bag">
        {crossSell.length === 0 ? <Empty text="No cross-sell opportunities flagged." /> : crossSell.map((c: any, i: number) => (
          <FieldRow key={i} label={safeTitle(c.label ?? c.product ?? c.key) || "Product"} value={safeTitle(c.status ?? c.reason) || "Opportunity"} />
        ))}
      </Section>
    </View>
  );
}

function ValCell({ label, value, tone, sub }: { label: string; value: string; tone?: string; sub?: string }) {
  return (
    <View style={styles.valCell}>
      <Text variant="caption" tone="muted">{label}</Text>
      <Text style={{ fontWeight: fontWeight.bold, color: tone ?? palette.ink }} numberOfLines={1}>{value}</Text>
      {sub ? <Text variant="caption" tone="faint">{sub}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  valGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  valCell: { width: "47%", flexGrow: 1, backgroundColor: palette.surfaceAlt, borderRadius: radius.sm, padding: spacing.md },
  holding: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.lineSoft },
  factor: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.xs },
  dot: { width: 7, height: 7, borderRadius: 4 },
  txRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.lineSoft },
});
