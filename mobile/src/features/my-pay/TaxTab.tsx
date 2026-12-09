/**
 * My pay → Tax declaration: the regime, the amounts you declare, a previous
 * employer's salary and, under the old regime, proofs — the web form's fields,
 * saved with PUT /api/me/pay/declaration.
 *
 * The year's tax under both regimes is the server's figure for what is SAVED
 * (the same calculation the web form runs); the app never works out tax itself.
 * The form is loaded only from the server's copy — saving a blank form over a
 * declaration it could not read would wipe it.
 */

import React, { useState } from "react";
import { View, ScrollView, KeyboardAvoidingView, Switch, StyleSheet } from "react-native";
import { Card } from "../../components/ui/Card";
import { Text } from "../../components/ui/Text";
import { TextField } from "../../components/ui/TextField";
import { Button } from "../../components/ui/Button";
import { Segmented } from "../../components/ui/Segmented";
import { StatusPill } from "../../components/ui/StatusPill";
import { Skeleton } from "../../components/ui/Skeleton";
import { StickyActionBar } from "../../components/form/StickyActionBar";
import { ErrorState } from "../../components/states";
import { toast } from "../../lib/toast";
import { errorMessage } from "../../lib/errors";
import { palette, spacing, radius } from "../../theme/tokens";
import { useMyDeclaration, useSaveDeclaration, isMissingEndpoint, type Declaration, type ProofKey, type Regime, type TaxDeclaration } from "./api";
import { amountOf, rupees } from "./format";
import { PROOF_STATUS } from "./labels";

export function TaxTab() {
  const { data, isLoading, isError, error, refetch } = useMyDeclaration();
  // Re-seeds the form from the server only after a save (not on a background refresh mid-edit).
  const [formKey, setFormKey] = useState(0);

  if (isError && !data) {
    if (isMissingEndpoint(error)) {
      return <Text variant="body" tone="muted" center style={{ marginTop: spacing["2xl"], paddingHorizontal: spacing.lg }}>Your tax declaration opens here after the CRM's next update.</Text>;
    }
    return <ErrorState message={(error as Error)?.message} onRetry={refetch} />;
  }
  if (isLoading || !data) {
    return <View style={{ padding: spacing.lg, gap: spacing.sm }}><Skeleton width="100%" height={110} /><Skeleton width="100%" height={80} /></View>;
  }
  return <TaxForm key={formKey} initial={data} onSaved={async () => { await refetch(); setFormKey((k) => k + 1); }} />;
}

function TaxForm({ initial, onSaved }: { initial: TaxDeclaration; onSaved: () => Promise<void> }) {
  const save = useSaveDeclaration();
  const [regime, setRegime] = useState<Regime>(initial.regime);
  const [d, setD] = useState<Declaration>(initial.declared);
  const [proofAmt, setProofAmt] = useState<Partial<Record<ProofKey, string>>>({});
  const set = <K extends keyof Declaration>(k: K, v: Declaration[K]) => setD((x) => ({ ...x, [k]: v }));
  const p = initial.projection;
  const better = p && p.yearOld !== p.yearNew ? (p.yearOld < p.yearNew ? "old" : "new") : null;

  const amount = (k: keyof Declaration, label: string) => (
    <TextField
      key={k}
      label={label}
      value={d[k] != null ? String(d[k]) : ""}
      onChangeText={(t) => set(k, amountOf(t) as never)}
      keyboardType="number-pad"
    />
  );

  const submit = (final: boolean) => {
    if (save.isPending) return;
    const proofs = Object.fromEntries(
      Object.entries(proofAmt).flatMap(([k, v]) => (v != null && v !== "" ? [[k, { amount: amountOf(v) ?? 0 }]] : []))
    ) as Partial<Record<ProofKey, { amount: number }>>;
    save.mutate(
      { regime, declared: d, submit: final, proofs: Object.keys(proofs).length ? proofs : undefined },
      {
        onSuccess: async () => {
          toast.success(final || initial.submitted ? "Saved. Your next payslip's tax uses it." : "Draft saved.");
          await onSaved();
        },
        onError: (e) => toast.error(errorMessage(e)),
      }
    );
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xl, gap: spacing.lg }} keyboardShouldPersistTaps="handled">
        <Card flat>
          <Text variant="subtitle" style={{ marginBottom: spacing.md }}>Your tax for {initial.fyLabel}</Text>
          {p ? (
            <>
              <View style={styles.tiles}>
                <Tile label="New regime" value={rupees(p.yearNew)} lower={better === "new"} />
                <Tile label="Old regime" value={rupees(p.yearOld)} lower={better === "old"} />
              </View>
              <View style={[styles.tile, { marginTop: spacing.sm }]}>
                <Text variant="caption" tone="muted">Deducted each month from now</Text>
                <Text variant="subtitle" style={{ fontVariant: ["tabular-nums"] }}>{rupees(p.monthlyTds)}</Text>
                <Text variant="caption" tone="faint">{rupees(p.alreadyDeducted)} deducted so far this year</Text>
              </View>
              <Text variant="caption" tone="muted" style={{ marginTop: spacing.sm }}>On what you have saved. The firm's CA has the final word; this is not tax advice.</Text>
            </>
          ) : (
            <Text variant="secondary">Your salary is not set in payroll yet, so your tax cannot be worked out. You can still declare.</Text>
          )}
        </Card>

        <Card flat>
          <Text variant="subtitle" style={{ marginBottom: spacing.md }}>Regime</Text>
          <Segmented options={[{ key: "new", label: "New regime" }, { key: "old", label: "Old regime" }]} value={regime} onChange={(v) => setRegime(v as Regime)} />
          <Text variant="secondary" style={{ marginTop: spacing.sm }}>
            {regime === "new"
              ? "Lower rates and a ₹75,000 standard deduction; deductions do not count."
              : "Higher rates, a ₹50,000 standard deduction, and the deductions below."}
          </Text>
        </Card>

        {regime === "old" ? (
          <Card flat>
            <Text variant="subtitle" style={{ marginBottom: spacing.md }}>Deductions this year</Text>
            {amount("rentPaid", "Rent you pay in the year (₹)")}
            <Text variant="label" tone="muted" style={{ marginBottom: spacing.xs }}>City</Text>
            <View style={{ marginBottom: spacing.lg }}>
              <Segmented options={[{ key: "other", label: "Other city" }, { key: "metro", label: "Metro" }]} value={d.metro ? "metro" : "other"} onChange={(v) => set("metro", v === "metro")} />
              <Text variant="caption" tone="faint" style={{ marginTop: 4 }}>Metro: Mumbai, Delhi, Kolkata or Chennai.</Text>
            </View>
            <TextField label="Landlord's name" value={d.landlordName ?? ""} onChangeText={(t) => set("landlordName", t)} autoCapitalize="words" maxLength={120} />
            <TextField label="Landlord's PAN" value={d.landlordPan ?? ""} onChangeText={(t) => set("landlordPan", t.toUpperCase())} autoCapitalize="characters" maxLength={10} />
            {initial.proofItems.filter((it) => it.key !== "rentPaid").map((it) => amount(it.key, it.label))}
            <ToggleRow label="I am 60 or older" value={!!d.seniorSelf} onChange={(v) => set("seniorSelf", v)} />
            <ToggleRow label="A parent I insure is 60 or older" value={!!d.seniorParents} onChange={(v) => set("seniorParents", v)} />
          </Card>
        ) : null}

        <Card flat>
          <Text variant="subtitle" style={{ marginBottom: spacing.md }}>Previous employer this year</Text>
          {amount("prevIncome", "Taxable salary there (₹)")}
          {amount("prevTds", "Tax they deducted (₹)")}
        </Card>

        {regime === "old" ? (
          <Card flat>
            <Text variant="subtitle">Proofs</Text>
            <Text variant="caption" tone="muted" style={{ marginBottom: spacing.md }}>Submit by {initial.proofDeadline}. After that, only verified proofs reduce your tax.</Text>
            {initial.proofItems.map((it) => {
              const declared = d[it.key] ?? 0;
              const pr = initial.proofs[it.key];
              if (!declared && !pr) return null;
              const st = pr ? PROOF_STATUS[pr.status] : null;
              return (
                <View key={it.key} style={styles.proof}>
                  <Text variant="body" style={{ color: palette.ink }}>{it.label}</Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: 4, marginBottom: spacing.sm, flexWrap: "wrap" }}>
                    <Text variant="caption" tone="muted">Declared {rupees(declared)}</Text>
                    {pr && st ? <StatusPill size="sm" label={`${st.label}${pr.amount != null ? ` · ${rupees(pr.amount)}` : ""}`} tone={st.tone} /> : null}
                  </View>
                  <TextField label="Amount with proof (₹)" value={proofAmt[it.key] ?? ""} onChangeText={(t) => setProofAmt((x) => ({ ...x, [it.key]: t }))} keyboardType="number-pad" />
                </View>
              );
            })}
            <Text variant="caption" tone="muted">Give the receipts or certificates to payroll; they verify each amount.</Text>
          </Card>
        ) : null}

        {initial.warnings.length > 0 ? (
          <View style={styles.warn}>
            {initial.warnings.map((w) => <Text key={w} variant="secondary" style={{ color: palette.ink70 }}>{w}</Text>)}
          </View>
        ) : null}
      </ScrollView>
      <StickyActionBar style={{ flexDirection: "row", gap: spacing.sm }}>
        {!initial.submitted ? <Button label="Save draft" variant="secondary" disabled={save.isPending} onPress={() => submit(false)} style={{ flex: 1 }} /> : null}
        <Button label={initial.submitted ? "Save changes" : "Submit"} loading={save.isPending} onPress={() => submit(true)} style={{ flex: 1 }} />
      </StickyActionBar>
    </KeyboardAvoidingView>
  );
}

function Tile({ label, value, lower }: { label: string; value: string; lower: boolean }) {
  return (
    <View style={[styles.tile, { flex: 1 }]}>
      <Text variant="caption" tone="muted">{label}</Text>
      <Text variant="subtitle" style={{ fontVariant: ["tabular-nums"] }}>{value}</Text>
      {lower ? <View style={{ alignSelf: "flex-start", marginTop: 4 }}><StatusPill size="sm" label="Lower for you" tone="success" /></View> : null}
    </View>
  );
}

function ToggleRow({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.toggle}>
      <Text variant="body" style={{ flex: 1, color: palette.ink }}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: palette.brand }} accessibilityLabel={label} />
    </View>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: "row", gap: spacing.sm },
  tile: { backgroundColor: palette.surfaceSunken, borderRadius: radius.md, padding: spacing.md, gap: 2 },
  proof: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line, marginBottom: spacing.md },
  toggle: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 48 },
  warn: { borderWidth: 1, borderColor: palette.warning, backgroundColor: palette.warningBg, borderRadius: radius.md, padding: spacing.md, gap: spacing.xs },
});
