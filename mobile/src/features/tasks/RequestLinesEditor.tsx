/**
 * The request table on New task (flag `taskRequestTable`, CRM ddb7893c) — the
 * web's Zoho-style subform as a stack of cards: one card per request of the
 * task's type (Financial, Non-financial or Insurance), each for the client or
 * a member of their family. A card asks only what its request uses
 * (lineColumns). Copy a card for the next member; the total is under them.
 */

import React, { useState } from "react";
import { View, Pressable, StyleSheet, Switch } from "react-native";
import { Feather } from "@expo/vector-icons";
import { Text } from "../../components/ui/Text";
import { Button } from "../../components/ui/Button";
import { TextField } from "../../components/ui/TextField";
import { SelectField } from "../../components/ui/SelectField";
import { inr } from "../../lib/format";
import { palette, radius, spacing } from "../../theme/tokens";
import { frequenciesFor, REQUEST_TYPE_BY_KEY, requestTypesFor, type TaskCategory } from "./request-types";
import { asksMode, lineColumnLabel, lineColumns, modeOptions, type ModeChoices } from "./request-lines";
import { MAX_LINES, changeLineRequest, copyLine, emptyLine, lineNum, type FamilyMember, type LineValues } from "./line-values";
import { Pick, SchemePicker } from "./pickers";

const SIP_DAYS = Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));

export function RequestLinesEditor({ lines, members, category, onChange, transactionModes, noFinancialMode, redemptionRoute }: {
  lines: LineValues[];
  /** The client and their family; more than one asks who each request is for. */
  members: FamilyMember[];
  category: Exclude<TaskCategory, "general">;
  onChange: (lines: LineValues[]) => void;
  /** The firm's Transaction Mode switch. */
  transactionModes?: boolean;
  /** The firm's switch for no Mode on Financial requests; a routed redemption keeps it. */
  noFinancialMode?: boolean;
  redemptionRoute?: boolean;
}) {
  const family = members.length > 1;
  const defaultMember = members.find((m) => m.isSelf)?.id ?? members[0]?.id ?? "";
  const options = requestTypesFor(category).map((r) => ({ value: r.key, label: r.label }));
  const setLine = (i: number, patch: Partial<LineValues>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const amounts = lines.map((l) => lineNum(l.amount)).filter((n): n is number => n != null);
  const total = amounts.length ? amounts.reduce((s, n) => s + n, 0) : null;
  const what = category === "financial" ? "transaction" : category === "insurance" ? "insurance request" : category === "equity" ? "equity request" : "service request";

  return (
    <View>
      <Text variant="label" tone="muted" style={{ marginBottom: spacing.xs }}>
        Requests<Text style={{ color: palette.danger }}> *</Text>
        <Text variant="caption" tone="muted"> · one per {what}{family ? ", anyone in the family" : ""}</Text>
      </Text>
      {lines.map((l, i) => (
        <LineCard key={l.key} index={i} line={l} members={members} family={family} defaultMember={defaultMember} options={options}
          onChange={(p) => setLine(i, p)}
          transactionModes={transactionModes}
          noFinancialMode={noFinancialMode}
          redemptionRoute={redemptionRoute}
          onRequest={(k) => onChange(lines.map((x, j) => (j === i ? changeLineRequest(x, k, { transactionModes }) : x)))}
          onCopy={lines.length < MAX_LINES ? () => onChange([...lines.slice(0, i + 1), copyLine(l), ...lines.slice(i + 1)]) : undefined}
          onRemove={lines.length > 1 ? () => onChange(lines.filter((_, j) => j !== i)) : undefined} />
      ))}
      {total != null && lines.length > 1 ? <Text variant="body" style={{ textAlign: "right", marginBottom: spacing.sm }}>Total {inr(total)}</Text> : null}
      {lines.length < MAX_LINES ? (
        <Button label="Add request" size="sm" variant="secondary" icon={<Feather name="plus" size={14} color={palette.ink} />}
          onPress={() => onChange([...lines, emptyLine(lines[lines.length - 1]?.investorId || defaultMember)])} />
      ) : null}
    </View>
  );
}

function LineCard({ index, line: l, members, family, defaultMember, options, onChange, onRequest, onCopy, onRemove, transactionModes, noFinancialMode, redemptionRoute }: {
  index: number; line: LineValues; members: FamilyMember[]; family: boolean; defaultMember: string;
  options: Array<{ value: string; label: string }>;
  onChange: (p: Partial<LineValues>) => void; onRequest: (key: string) => void; onCopy?: () => void; onRemove?: () => void;
  transactionModes?: boolean;
  noFinancialMode?: boolean;
  redemptionRoute?: boolean;
}) {
  const modes: ModeChoices = { transactionModes };
  const [picking, setPicking] = useState<null | "scheme" | "fromScheme">(null);
  const req = REQUEST_TYPE_BY_KEY[l.requestKey];
  const cols = lineColumns(req);
  const catalog = req?.catalog !== false;
  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Text variant="label" tone="muted" style={{ flex: 1 }}>REQUEST {index + 1}</Text>
        {onCopy ? <Pressable onPress={onCopy} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Copy request ${index + 1}`}><Feather name="copy" size={15} color={palette.muted} /></Pressable> : null}
        {onRemove ? <Pressable onPress={onRemove} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove request ${index + 1}`}><Feather name="trash-2" size={15} color={palette.danger} /></Pressable> : null}
      </View>
      {family ? (
        <SelectField label="For" value={l.investorId || defaultMember}
          options={members.map((m) => ({ value: m.id, label: `${m.name}${m.role && m.role !== "—" ? ` (${m.role})` : ""}` }))}
          onChange={(v) => onChange({ investorId: v })} />
      ) : null}
      <SelectField label="Request" required value={l.requestKey || null} placeholder="Pick the request" options={options} onChange={onRequest} />
      {cols.has("fromScheme") ? <Pick label={lineColumnLabel("fromScheme", req)} value={l.fromSchemeName} onPress={() => setPicking("fromScheme")} /> : null}
      {cols.has("scheme")
        ? catalog
          ? <Pick label={lineColumnLabel("scheme", req)} value={l.schemeName} onPress={() => setPicking("scheme")} onClear={l.schemeName ? () => onChange({ schemeName: "", schemeCode: "", amcName: "", assetCategory: "" }) : undefined} />
          : <TextField label={lineColumnLabel("scheme", req)} value={l.schemeName} placeholder={req?.key === "aif" ? "AIF name" : "PMS strategy / provider"} onChangeText={(v) => onChange({ schemeName: v.slice(0, 250), schemeCode: "" })} />
        : null}
      {cols.has("amount") ? <TextField label={`${lineColumnLabel("amount", req)} (₹)`} value={l.amount} onChangeText={(v) => onChange({ amount: v })} keyboardType="decimal-pad" /> : null}
      {cols.has("units") ? (
        <>
          <View style={styles.switchRow}>
            <Text variant="body" style={{ flex: 1 }}>All units</Text>
            <Switch value={l.allUnits} onValueChange={(v) => onChange({ allUnits: v })} trackColor={{ true: palette.brand, false: palette.line }} />
          </View>
          {!l.allUnits ? <TextField label="Units" value={l.units} onChangeText={(v) => onChange({ units: v })} keyboardType="decimal-pad" /> : null}
        </>
      ) : null}
      {cols.has("sipDay") || cols.has("frequency") ? (
        <View style={{ flexDirection: "row", gap: spacing.sm }}>
          {cols.has("sipDay") && l.frequency !== "daily" ? <View style={{ flex: 1 }}><SelectField label={lineColumnLabel("sipDay", req)} value={l.sipDay || null} placeholder="Day" options={SIP_DAYS} onChange={(v) => onChange({ sipDay: v })} /></View> : null}
          {cols.has("frequency") ? <View style={{ flex: 1 }}><SelectField label="Frequency" value={l.frequency} options={frequenciesFor(l.requestKey).map(([value, label]) => ({ value, label }))} onChange={(v) => onChange({ frequency: v, ...(v === "daily" ? { sipDay: "" } : {}) })} /></View> : null}
        </View>
      ) : null}
      {cols.has("folio") ? <TextField label={lineColumnLabel("folio", req)} value={l.folio} onChangeText={(v) => onChange({ folio: v.slice(0, 60) })} autoCapitalize="characters" /> : null}
      {asksMode(req, { noFinancialMode, redemptionRoute }) ? (
        <SelectField label={lineColumnLabel("mode", req, modes)} required={req?.key === "kyc_renewal"} value={l.mode || null} placeholder={req?.key === "kyc_renewal" ? "Which KYC?" : "Not set"}
          options={[...(l.mode && req?.key !== "kyc_renewal" ? [{ value: "", label: "Not set" }] : []), ...modeOptions(l.requestKey, modes).map(([value, label]) => ({ value, label }))]}
          onChange={(v) => onChange({ mode: v as LineValues["mode"] })} />
      ) : null}
      <TextField label="Note" value={l.note} placeholder="Optional" onChangeText={(v) => onChange({ note: v.slice(0, 300) })} />
      {picking ? (
        <SchemePicker onClose={() => setPicking(null)} onPick={(s) => {
          onChange(picking === "fromScheme"
            ? { fromSchemeName: s.schemeName, fromSchemeCode: s.schemeCode }
            : { schemeName: s.schemeName, schemeCode: s.schemeCode, amcName: s.amc ?? "", assetCategory: s.category ?? "" });
          setPicking(null);
        }} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderColor: palette.line, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.md, backgroundColor: palette.surface },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.md, marginBottom: spacing.sm },
  switchRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.md, minHeight: 40 },
});
