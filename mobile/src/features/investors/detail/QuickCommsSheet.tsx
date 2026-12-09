/**
 * Quick-Comms dispatcher — pick an approved template, fill its variables (typed
 * inputs), and send via the comms pipeline. Parity with the web QuickCommsPanel.
 */

import { dispatchFailureMessage } from "../../../lib/dispatch-messages";
import { toast } from "../../../lib/toast";
import React, { useMemo, useState } from "react";
import { View, ScrollView, Pressable, Switch, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Text } from "../../../components/ui/Text";
import { Button } from "../../../components/ui/Button";
import { TextField } from "../../../components/ui/TextField";
import { BottomSheet } from "../../../components/ui/BottomSheet";
import { DateField } from "../../../components/form/DateField";
import { EmptyState } from "../../../components/states";
import { titleCase } from "../../../lib/format";
import { palette, radius, spacing, fontWeight } from "../../../theme/tokens";
import { useInvestorTemplates, useDispatchComm, type CommSubject } from "../api";
import { asIcon } from "../../../lib/icons";

interface TVar { key: string; type: string; required?: boolean }
interface Template { id: string; key: string; channel: string; name: string; description?: string; category?: string; variables?: TVar[] }
/** A template's declared variables — a list of { key }; anything else is none. */
const varsOf = (t: Template | null): TVar[] => (Array.isArray(t?.variables) ? t!.variables.filter((v) => v && typeof v.key === "string") : []);
const chIcon = (c: string) => (c === "whatsapp" ? "message-circle" : c === "email" ? "mail" : "message-square");

export function QuickCommsSheet({
  id, visible, onClose, subject = "investor",
}: {
  id: string;
  visible: boolean;
  onClose: () => void;
  /** Prospects get template sends too — the route differs, the UI doesn't. */
  subject?: CommSubject;
}) {
  const { data, isLoading } = useInvestorTemplates(id, visible, subject);
  const dispatch = useDispatchComm(id, subject);
  const [selected, setSelected] = useState<Template | null>(null);
  const [vars, setVars] = useState<Record<string, any>>({});

  const raw = Array.isArray(data) ? data : data?.templates;
  const templates: Template[] = (Array.isArray(raw) ? raw : []).filter((t: any) => t && (t.id || t.key));
  const missingRequired = useMemo(
    () => varsOf(selected).some((v) => v.required && !String(vars[v.key] ?? "").trim()),
    [selected, vars]
  );

  const [notSent, setNotSent] = useState<string | null>(null);
  const close = () => { setSelected(null); setVars({}); setNotSent(null); onClose(); };
  const pick = (t: Template) => {
    setSelected(t);
    const init: Record<string, any> = {};
    varsOf(t).forEach((v) => { init[v.key] = v.type === "boolean" ? false : ""; });
    setVars(init);
  };
  const send = () => {
    if (!selected) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    dispatch.mutate(
      { channel: selected.channel, templateKey: selected.key, variables: vars },
      {
        // A lead's send answers 200 even when the pipeline skipped or failed it
        // (a client's answers 422): never report that as sent.
        onSuccess: (r: any) => {
          if (r?.status === "skipped" || r?.status === "failed") {
            setNotSent(dispatchFailureMessage(r, selected.channel === "sms" ? "sms" : selected.channel === "whatsapp" ? "whatsapp" : "email"));
            return;
          }
          toast.success("Sent");
          close();
        },
      }
    );
  };

  return (
    <BottomSheet visible={visible} onClose={close} title={selected ? selected.name : "Quick comms"}>
      <ScrollView style={{ maxHeight: 460 }} showsVerticalScrollIndicator={false}>
        {!selected ? (
          isLoading ? <Text tone="muted">Loading templates…</Text>
          : templates.length === 0 ? <EmptyState icon="send" title="No approved templates" message="Approve templates in the Templates module to send from here." />
          : templates.map((t) => (
            <Pressable key={t.id ?? t.key} style={styles.tRow} onPress={() => pick(t)}>
              <Feather name={asIcon(chIcon(t.channel))} size={16} color={palette.brand} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: fontWeight.medium }} numberOfLines={1}>{t.name || t.key}</Text>
                <Text variant="caption" tone="muted" numberOfLines={1}>{[titleCase(t.channel), titleCase(t.category)].filter(Boolean).join(" · ")}</Text>
              </View>
              <Feather name="chevron-right" size={18} color={palette.faint} />
            </Pressable>
          ))
        ) : (
          <View>
            <Pressable onPress={() => setSelected(null)} style={styles.back}><Feather name="chevron-left" size={16} color={palette.brand} /><Text variant="caption" style={{ color: palette.brand }}>All templates</Text></Pressable>
            {varsOf(selected).length === 0 ? (
              <Text variant="caption" tone="muted" style={{ marginBottom: spacing.md }}>No variables — ready to send.</Text>
            ) : varsOf(selected).map((v) => (
              <VarInput key={v.key} v={v} value={vars[v.key]} onChange={(val) => setVars((s) => ({ ...s, [v.key]: val }))} />
            ))}
            <View style={{ height: spacing.md }} />
            <Button label={`Send ${titleCase(selected.channel)}`} full loading={dispatch.isPending} disabled={missingRequired} onPress={send} icon={<Feather name="send" size={15} color={palette.white} />} />
            {dispatch.isError || notSent ? <Text variant="caption" style={{ color: palette.danger, marginTop: spacing.sm }}>{notSent ?? (dispatch.error as any)?.message ?? "Send failed."}</Text> : null}
          </View>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

function VarInput({ v, value, onChange }: { v: TVar; value: any; onChange: (val: any) => void }) {
  const label = titleCase(v.key) + (v.required ? " *" : "");
  if (v.type === "date") return <DateField label={label} value={value ?? ""} onChange={onChange} />;
  if (v.type === "boolean") {
    return (
      <View style={styles.switchRow}>
        <Text style={{ flex: 1 }}>{label}</Text>
        <Switch value={!!value} onValueChange={onChange} trackColor={{ true: palette.brand }} />
      </View>
    );
  }
  const numeric = v.type === "number" || v.type === "currency";
  return <TextField label={label} value={String(value ?? "")} onChangeText={onChange} keyboardType={numeric ? "numeric" : "default"} />;
}

const styles = StyleSheet.create({
  tRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.lineSoft },
  back: { flexDirection: "row", alignItems: "center", gap: 2, marginBottom: spacing.md },
  switchRow: { flexDirection: "row", alignItems: "center", paddingVertical: spacing.sm },
});
