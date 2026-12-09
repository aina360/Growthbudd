import React, { useEffect, useState } from "react";
import { AppState, Linking, Platform, View, Pressable } from "react-native";
import { Feather } from "@expo/vector-icons";
import { toneColors, type Tone } from "../../theme";
import { useRouter } from "expo-router";
import { Card, Text, Button } from "../../components/ui";
import { usePrefs } from "../../state/prefs";
import { useOfflineQueue } from "../../lib/offlineQueue";
import { callPermissionGranted, enableSimCalls, simCallsAvailable, syncSimCalls, useCallSyncStatus } from "./simCallSync";
import { toast } from "../../lib/toast";
import { errorMessage } from "../../lib/errors";
import { spacing, palette, fontWeight } from "../../theme/tokens";

export function CallLoggingCard() {
  const enabled = usePrefs(s => s.autoLogCalls);
  const status = useCallSyncStatus();
  const items = useOfflineQueue(s => s.items);
  const queued = items.filter(item => item.label === "SIM call");
  const [permission, setPermission] = useState<boolean | null>(null);
  const [enabling, setEnabling] = useState(false);
  // A slim strip by default; the how-it-works text is one tap away.
  const [open, setOpen] = useState(false);
  const router = useRouter();
  useEffect(() => {
    let active = true;
    const check = () => { void callPermissionGranted().then(ok => { if (active) setPermission(ok); }).catch(() => { if (active) setPermission(false); }); };
    check();
    const sub = AppState.addEventListener("change", state => { if (state === "active") check(); });
    return () => { active = false; sub.remove(); };
  }, [enabled]);
  const enable = async () => {
    setEnabling(true);
    try {
      if (await enableSimCalls()) { setPermission(true); toast.success("Automatic CRM call logging enabled from now"); }
      else toast.info("Permission was not granted. Manual call logging is available.");
    } catch (e) { toast.error(errorMessage(e)); }
    finally { setEnabling(false); }
  };
  const title = !simCallsAvailable ? "Manual call logging" : !enabled ? "Automatic call logging is off" : permission === false ? "Call permission needs attention" : "Automatic CRM call logging";
  const tone: Tone = !simCallsAvailable ? "info" : !enabled ? "warning" : permission === false ? "danger" : "success";
  const tc = toneColors(tone);
  const icon = !simCallsAvailable ? "phone-call" : !enabled ? "phone-off" : permission === false ? "alert-circle" : "check-circle";
  const short = !simCallsAvailable ? "Log each call when you come back"
    : !enabled ? "Turn on to capture calls automatically"
    : status.checkedAt ? `Last check ${new Date(status.checkedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })} · ${status.matched} new` : "Not checked yet";
  return <Card flat style={{ paddingVertical: spacing.md }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${title}. ${short}`} onPress={() => setOpen((v) => !v)} style={{ flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 40 }}>
      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: tc.bg, alignItems: "center", justifyContent: "center" }}>
        <Feather name={icon as any} size={17} color={tc.fg} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="label" style={{ color: palette.ink, fontWeight: fontWeight.semibold }} numberOfLines={1}>{title}</Text>
        <Text variant="caption" tone="muted" numberOfLines={1}>{short}</Text>
      </View>
      <Feather name={open ? "chevron-up" : "info"} size={17} color={palette.faint} />
    </Pressable>
    {open ? (
      <View style={{ marginTop: spacing.sm, gap: spacing.sm }}>
        <Text variant="caption" tone="muted">
          {!simCallsAvailable ? "Calls started from Aina CRM prompt for a manual log when you return. This build does not support Android call-log import." : enabled ? "Matching incoming, outgoing, missed and rejected calls sync while Aina CRM is open or when you return." : "Enable Android call-log access to capture CRM calls, including calls made outside Aina CRM. You can turn it off in Preferences."}
        </Text>
        <Text variant="caption" tone="muted">For a discussion summary, open a logged call and choose its participant-consented recording. Hindi and Gujarati speech can be summarized in English.</Text>
      </View>
    ) : null}
    {queued.length ? <Button label={`${queued.length} call${queued.length === 1 ? "" : "s"} awaiting sync or review`} variant="ghost" onPress={() => router.push("/sync" as any)} /> : null}
    {status.error ? <Text variant="caption" tone="danger" style={{ marginTop: spacing.sm }}>{status.error}</Text> : null}
    {(simCallsAvailable && !enabled) || (enabled && simCallsAvailable && permission !== false) || (enabled && permission === false && Platform.OS !== "web") ? (
      <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
        {simCallsAvailable && !enabled ? <Button label="Enable automatic logging" loading={enabling} onPress={enable} /> : null}
        {enabled && simCallsAvailable && permission !== false ? <Button label="Sync phone calls" variant="secondary" loading={status.busy} onPress={() => syncSimCalls().catch(e => toast.error(errorMessage(e)))} /> : null}
        {enabled && permission === false && Platform.OS !== "web" ? <Button label="Allow call-log access in phone settings" variant="secondary" onPress={() => Linking.openSettings()} /> : null}
      </View>
    ) : null}
  </Card>;
}
