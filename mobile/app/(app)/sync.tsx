import React from "react";
import { View } from "react-native";
import { Stack } from "expo-router";
import { Screen } from "../../src/components/ui/Screen";
import { Card } from "../../src/components/ui/Card";
import { Text } from "../../src/components/ui/Text";
import { Button } from "../../src/components/ui/Button";
import { BottomSheet, TextField } from "../../src/components/ui";
import { useOfflineQueue, editableQueueFields, type QueuedWrite } from "../../src/lib/offlineQueue";
import { confirmDelete } from "../../src/lib/confirm";
import { toast } from "../../src/lib/toast";
import { spacing } from "../../src/theme/tokens";
import { fmtDateTime } from "../../src/lib/format";

export default function SyncScreen() {
  const [editing, setEditing] = React.useState<QueuedWrite | null>(null);
  const [fields, setFields] = React.useState<Record<string, string>>({});
  const [expanded, setExpanded] = React.useState<string | null>(null);
  const { items, flushing, storageError, legacyPending, retry, discard, flush } = useOfflineQueue();
  const run = (action: () => Promise<unknown>) => { void action().catch((e: unknown) => toast.error(e instanceof Error ? e.message : "Sync failed")); };
  return <>
    <Stack.Screen options={{ headerShown: true, title: "Sync" }} />
    <Screen padded scroll contentStyle={{ paddingVertical: spacing.lg, gap: spacing.md }}>
      <Text variant="title">{items.length} saved {items.length === 1 ? "change" : "changes"}</Text>
      <Text tone="muted">Kept on this phone until the CRM confirms them.</Text>
      {storageError ? <Text tone="danger">{storageError}</Text> : null}
      {legacyPending ? <Text tone="muted">This device has changes from an older app version without an account identity. They are preserved and will not sync automatically. Contact your administrator for recovery.</Text> : null}
      {items.length ? <Button label={flushing ? "Syncing…" : "Sync now"} disabled={flushing} onPress={() => run(flush)} /> : null}
      {items.map((item) => <Card key={item.id} style={{ gap: spacing.sm }}>
        <Text variant="label">{typeof item.label === "string" && item.label ? item.label : "Saved change"}</Text>
        <Text variant="caption" tone="muted">{fmtDateTime(item.at)} · {item.status === "failed" ? "Needs review" : item.attempts ? "Waiting to retry" : "Pending"}</Text>
        {item.error ? <Text tone="danger">{String(item.error)}</Text> : null}
        <Button label={expanded === item.id ? "Hide saved details" : "Inspect saved details"} variant="ghost" onPress={() => setExpanded(expanded === item.id ? null : item.id)} />
        {expanded === item.id ? <View style={{ gap: spacing.xs }}>{Object.entries((item.body ?? {}) as Record<string, unknown>).filter(([key, value]) => ["name", "phone", "email", "subject", "notes", "note", "status", "nextFollowUpAt", "occurredAt"].includes(key) && value != null).map(([key, value]) => <Text selectable key={key} variant="caption">{key.replace(/([A-Z])/g, " $1")}: {typeof value === "object" ? JSON.stringify(value) : String(value)}</Text>)}</View> : null}
        {editableQueueFields(item).length ? <Button label="Correct details" variant="secondary" disabled={flushing} onPress={() => { setEditing(item); setFields(Object.fromEntries(editableQueueFields(item).map(k => [k, String((item.body as Record<string, unknown>)[k] ?? "")]))); }} /> : null}
        <View style={{ flexDirection: "row", gap: spacing.sm }}>
          <Button label="Retry" variant="secondary" disabled={flushing} onPress={() => run(() => retry(item.id))} />
          <Button label="Discard" variant="secondary" disabled={flushing} onPress={() => confirmDelete({ title: "Discard saved change?", message: "This removes the change from this device. If an earlier request reached the server, its saved record will remain there.", confirmLabel: "Discard" }, () => discard(item.id))} />
        </View>
      </Card>)}
      {!items.length ? <Text tone="muted">No changes waiting to sync.</Text> : null}
    </Screen>
    <BottomSheet visible={!!editing} onClose={() => { if (!flushing) setEditing(null); }} title="Correct rejected details">
      {Object.entries(fields).map(([key, value]) => <TextField key={key} label={key.charAt(0).toUpperCase() + key.slice(1)} value={value} onChangeText={v => setFields(f => ({ ...f, [key]: v }))} multiline={["notes", "note"].includes(key)} />)}
      <Button label="Save correction & retry" loading={flushing} onPress={() => { if (editing) run(async () => { await useOfflineQueue.getState().reviseFields(editing.id, fields); setEditing(null); }); }} />
    </BottomSheet>
  </>;
}
