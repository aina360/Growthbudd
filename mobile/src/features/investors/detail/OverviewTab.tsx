/**
 * Overview tab — client health score, the risk/nominee/KYC/review summary grid,
 * the client's open tasks (one-tap complete) and upcoming meetings, and the
 * review-cadence editor (PATCHes reviewFrequency).
 */

import React, { useEffect, useState } from "react";
import { View, StyleSheet } from "react-native";
import { Text } from "../../../components/ui/Text";
import { Button } from "../../../components/ui/Button";
import { Segmented } from "../../../components/ui/Segmented";
import { palette, radius, spacing, fontWeight } from "../../../theme/tokens";
import { fmtDate, titleCase, timeAgo } from "../../../lib/format";
import { asArray, asObject, moneyOrDash, numOrNull, safeTitle, textOf } from "../safe";
import { Section, FieldRow } from "./primitives";
import { useSetReviewCadence } from "../api";
import { canNominate, clientTypeLabel } from "../client-types";
import { ClientOpportunities } from "../../opportunities/ClientOpportunities";
import { RecordNotes } from "../../notes/RecordNotes";
import { ClientWork } from "./ClientWork";

const healthTone = (n: number) => (n >= 70 ? palette.success : n >= 40 ? palette.warning : palette.danger);
const BAND_LABEL: Record<string, string> = { green: "Healthy", amber: "Watch", red: "At risk" };
const BAND_COLOR: Record<string, string> = { green: palette.success, amber: palette.warning, red: palette.danger };
const CADENCE = [
  { key: "monthly", label: "Monthly" },
  { key: "quarterly", label: "Quarterly" },
  { key: "half_yearly", label: "Half-yearly" },
  { key: "annual", label: "Annual" },
];

export function OverviewTab({ d, id, startOpportunity }: { d: any; id: string; startOpportunity?: string }) {
  const inv = d.investor ?? {};
  // The CRM's health card (ClientHealthCard): the live score, its band, and each
  // factor that cost points — label, why, −points. An older server sends no
  // breakdown; then the stored score shows alone.
  const health = d.health && typeof d.health === "object" ? (d.health as { score?: unknown; band?: unknown; factors?: unknown }) : null;
  const rawScore = numOrNull(health?.score ?? inv.healthScore);
  const score = rawScore == null ? null : Math.round(rawScore);
  const band: string | null = textOf(health?.band ?? inv.healthBand) || null;
  const factors = asArray<{ key?: string; label?: unknown; why?: unknown; deduction?: unknown }>(health?.factors);

  return (
    <View>
      {/* Client health */}
      <Section title="Client health" icon="heart">
        <View style={styles.healthRow}>
          <View style={[styles.gauge, { borderColor: score != null ? healthTone(score) : palette.line }]}>
            <Text style={{ fontSize: 26, fontWeight: fontWeight.bold, color: score != null ? healthTone(score) : palette.muted }}>{score ?? "—"}</Text>
            <Text variant="caption" tone="muted">/ 100</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: fontWeight.semibold, color: band ? BAND_COLOR[band] ?? palette.ink : palette.muted }}>{band ? BAND_LABEL[band] ?? titleCase(band) : "Not scored"}</Text>
            {health && factors.length === 0 ? (
              <Text variant="caption" style={{ color: palette.success, marginTop: 2 }}>All checks green — nothing flagged.</Text>
            ) : !health && inv.healthScoredAt ? (
              <Text variant="caption" tone="muted">Scored {timeAgo(inv.healthScoredAt)}</Text>
            ) : null}
          </View>
        </View>
        {factors.slice(0, 5).map((f, idx) => (
          <View key={`${textOf(f.key)}-${idx}`} style={styles.factor}>
            <View style={{ flex: 1 }}>
              <Text variant="caption" style={{ fontWeight: fontWeight.semibold }} numberOfLines={1}>{textOf(f.label, "Check")}</Text>
              {textOf(f.why) ? <Text variant="caption" tone="muted" numberOfLines={2}>{textOf(f.why)}</Text> : null}
            </View>
            {numOrNull(f.deduction) != null ? <Text variant="caption" style={{ color: palette.danger, fontWeight: fontWeight.bold }}>−{numOrNull(f.deduction)}</Text> : null}
          </View>
        ))}
        {factors.length > 5 ? <Text variant="caption" tone="muted" style={{ marginTop: 4 }}>+ {factors.length - 5} more</Text> : null}
      </Section>

      {/* Summary grid */}
      <Section title="Risk / nominee / KYC / review" icon="grid">
        <View style={styles.grid}>
          <SummaryCard label="Risk profile" value={safeTitle(inv.riskProfile) || "Not assessed"} sub={inv.riskProfileSignedAt ? `Signed ${fmtDate(inv.riskProfileSignedAt)}` : "Pending"} />
          {canNominate(inv.investorCategory)
            ? <SummaryCard label="Nominee" value={textOf(inv.nomineeName) || (asObject(inv.typeDetails).nominationOptOut ? "Opted out" : "Not set")} sub={safeTitle(inv.nomineeRelation) || "—"} />
            : <SummaryCard label="Client type" value={clientTypeLabel(inv.investorCategory)} sub="No nomination" />}
          <SummaryCard label="KYC" value={safeTitle(inv.kycStatus) || "—"} sub={textOf(inv.ckycNumber) || "No CKYC"} />
          <SummaryCard label="Last review" value={inv.lastReviewAt ? timeAgo(inv.lastReviewAt) : "Never"} sub={inv.nextReviewAt ? `Next ${fmtDate(inv.nextReviewAt)}` : "No next set"} />
        </View>
      </Section>

      <ClientWork d={d} id={id} />

      <ClientOpportunities investorId={id} startWith={startOpportunity} />

      <RecordNotes type="investor" id={id} limit={5} />

      <ReviewCadence id={id} current={textOf(inv.reviewFrequency) || undefined} family={d.family?.reviewFrequency ? (textOf(d.family.familyName) || "the family") : null} />

      {/* Financial snapshot */}
      <Section title="Financials" icon="dollar-sign">
        <FieldRow label="AUM" value={moneyOrDash(inv.aum)} />
        <FieldRow label="Monthly SIP" value={moneyOrDash(inv.activeSipAmount)} />
        <FieldRow label="Lifetime inflow" value={moneyOrDash(inv.lifetimeInflow)} />
        <FieldRow label="Lifetime outflow" value={moneyOrDash(inv.lifetimeOutflow)} />
        <FieldRow label="Total lumpsum" value={moneyOrDash(d.totalLumpsum)} />
      </Section>
    </View>
  );
}

/** A family member's cadence is the family's (the CRM ignores a change here). */
function ReviewCadence({ id, current, family }: { id: string; current?: string; family: string | null }) {
  // Every hook before the family branch: the branch can flip on a refetch (the
  // client joins a family), and a hook below it would change the hook count.
  const [val, setVal] = useState<string>(current ?? "quarterly");
  useEffect(() => { if (current) setVal(current); }, [current]);
  const save = useSetReviewCadence(id);
  if (family) {
    return (
      <Section title="Review cadence" icon="repeat">
        <Text style={{ fontWeight: fontWeight.semibold }}>{CADENCE.find((c) => c.key === current)?.label ?? (current ? titleCase(current) : "—")}</Text>
        <Text variant="caption" tone="muted">From {family} — change it on the family.</Text>
      </Section>
    );
  }
  const changed = val !== (current ?? "");
  return (
    <Section title="Review cadence" icon="repeat">
      <Segmented<string> options={CADENCE} value={val} onChange={setVal} />
      <View style={{ height: spacing.md }} />
      <Button label="Update cadence" onPress={() => save.mutate({ reviewFrequency: val })} loading={save.isPending} disabled={!changed} full />
      {save.isSuccess && !changed ? <Text variant="caption" style={{ color: palette.success, marginTop: spacing.sm }}>Cadence updated — next review recalculated.</Text> : null}
    </Section>
  );
}

function SummaryCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <View style={styles.sum}>
      <Text variant="caption" tone="muted">{label}</Text>
      <Text style={{ fontWeight: fontWeight.semibold }} numberOfLines={1}>{value}</Text>
      <Text variant="caption" tone="faint" numberOfLines={1}>{sub}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  factor: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm, paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.lineSoft },
  healthRow: { flexDirection: "row", alignItems: "center", gap: spacing.lg },
  gauge: { width: 72, height: 72, borderRadius: 36, borderWidth: 3, alignItems: "center", justifyContent: "center", backgroundColor: palette.surfaceAlt },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  sum: { width: "47%", flexGrow: 1, backgroundColor: palette.surfaceAlt, borderRadius: radius.sm, padding: spacing.md },
});
