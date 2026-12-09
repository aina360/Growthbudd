/**
 * More — the single home for every module that isn't a bottom tab. It replaced
 * the drawer, which duplicated this list and could only be opened from two of
 * the five tabs. Groups come from src/navigation/menu.ts and are gated on the
 * same capabilities the server enforces; items that ARE tabs are left out.
 */

import React from "react";
import { Pressable, View, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { Screen, Text, Card } from "../../../src/components/ui";
import { useMe, hasAnyCap } from "../../../src/api/me";
import { useOfflineQueue } from "../../../src/lib/offlineQueue";
import { MENU, type MenuItem } from "../../../src/navigation/menu";
import { useMenuLayout, arrange } from "../../../src/state/menuLayout";
import { palette, spacing, radius, fontWeight } from "../../../src/theme/tokens";
import { toneColors, type Tone } from "../../../src/theme";

/** Menu entries that are bottom tabs now — listing them here would push a second copy. */
const TAB_KEYS = new Set(["investors", "leads", "activities"]);

const GROUP_TONES: Tone[] = ["brand", "info", "violet", "success", "warning"];

const WORK: MenuItem[] = [
  { key: "tasks", label: "Tasks & follow-ups", icon: "check-square", route: "/tasks" },
  { key: "business-entries", label: "Business entries", icon: "file-text", route: "/m/business-entries" },
  { key: "mobile-targets", label: "Targets & achievement", icon: "target", route: "/m/mobile-targets" },
  { key: "approvals", label: "Approvals", icon: "check-circle", route: "/m/approvals" },
  { key: "team-today", label: "Team today", icon: "users", route: "/m/team-today" },
];
const APP: MenuItem[] = [
  { key: "sync", label: "Offline sync", icon: "refresh-cw", route: "/sync" },
  { key: "settings", label: "Settings", icon: "settings", route: "/settings" },
];

export default function More() {
  const router = useRouter();
  const caps = useMe().data?.capabilities;
  const pending = useOfflineQueue((s) => s.items.length);
  const layout = useMenuLayout();
  React.useEffect(() => { if (!layout.hydrated) layout.hydrate(); }, [layout.hydrated]);
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState<{ order: string[]; hidden: Set<string> }>({ order: [], hidden: new Set() });

  const defaultGroups = [
    { title: "Your work", items: WORK },
    ...MENU.map((g) => ({ title: g.title, items: g.items.filter((it) => !TAB_KEYS.has(it.key) && (!it.anyCap || hasAnyCap(caps, it.anyCap))) })),
  ].filter((g) => g.items.length > 0);
  const all = defaultGroups.flatMap((g) => g.items);
  // Each group has its own colour (kept when the user re-arranges), so a
  // module is found by colour as well as by name.
  const toneOf = new Map<string, Tone>();
  defaultGroups.forEach((g, gi) => g.items.forEach((it) => toneOf.set(it.key, GROUP_TONES[gi % GROUP_TONES.length])));
  APP.forEach((it) => toneOf.set(it.key, "neutral"));
  const chip = (k: string) => toneColors(toneOf.get(k) ?? "brand");
  const byKey = new Map(all.map((it) => [it.key, it]));
  const customised = layout.order !== null || layout.hidden.length > 0;
  const hidden = new Set(layout.hidden);

  const groups = customised
    ? [{ title: "My modules", items: arrange(all.map((it) => it.key), layout.order).filter((k) => !hidden.has(k)).map((k) => byKey.get(k)!).filter(Boolean) }, { title: "App", items: APP }]
    : [...defaultGroups, { title: "App", items: APP }];

  const startEdit = () => {
    setDraft({ order: arrange(all.map((it) => it.key), layout.order), hidden: new Set(layout.hidden) });
    setEditing(true);
  };
  const move = (i: number, d: -1 | 1) => setDraft((s) => {
    const j = i + d;
    if (j < 0 || j >= s.order.length) return s;
    const order = [...s.order];
    [order[i], order[j]] = [order[j], order[i]];
    return { ...s, order };
  });
  const toggle = (k: string) => setDraft((s) => {
    const h = new Set(s.hidden);
    if (h.has(k)) h.delete(k); else h.add(k);
    return { ...s, hidden: h };
  });
  const done = () => { layout.save(draft.order, [...draft.hidden]); setEditing(false); };
  const reset = () => { layout.reset(); setEditing(false); };

  if (editing) {
    return (
      <Screen scroll padded contentStyle={{ paddingTop: spacing.md, paddingBottom: spacing["3xl"] }}>
        <View style={styles.editHead}>
          <Text variant="subtitle" style={{ flex: 1 }}>Arrange modules</Text>
          <Pressable accessibilityRole="button" onPress={() => setEditing(false)} style={styles.headBtn}><Text tone="muted">Cancel</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={done} style={[styles.headBtn, styles.doneBtn]}><Text style={{ color: palette.white, fontWeight: fontWeight.semibold }}>Done</Text></Pressable>
        </View>
        <Text variant="caption" tone="muted" style={{ marginBottom: spacing.md }}>Move modules up or down, and hide the ones you don't use.</Text>
        <Card flat style={{ padding: 0, overflow: "hidden" }}>
          {draft.order.map((k, i) => {
            const it = byKey.get(k);
            if (!it) return null;
            const off = draft.hidden.has(k);
            return (
              <View key={k} style={[styles.row, i < draft.order.length - 1 && styles.divider, { paddingVertical: spacing.xs, paddingHorizontal: spacing.md, gap: spacing.sm }]}>
                <Feather name={it.icon} size={16} color={off ? palette.faint : chip(k).fg} />
                <Text variant="body" numberOfLines={2} style={{ flex: 1, color: off ? palette.faint : palette.ink }}>{it.label}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`Move ${it.label} up`} disabled={i === 0} onPress={() => move(i, -1)} style={[styles.iconBtn, i === 0 && { opacity: 0.3 }]}>
                  <Feather name="arrow-up" size={17} color={palette.ink} />
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={`Move ${it.label} down`} disabled={i === draft.order.length - 1} onPress={() => move(i, 1)} style={[styles.iconBtn, i === draft.order.length - 1 && { opacity: 0.3 }]}>
                  <Feather name="arrow-down" size={17} color={palette.ink} />
                </Pressable>
                <Pressable accessibilityRole="switch" accessibilityState={{ checked: !off }} accessibilityLabel={`${off ? "Show" : "Hide"} ${it.label}`} onPress={() => toggle(k)} style={styles.iconBtn}>
                  <Feather name={off ? "eye-off" : "eye"} size={17} color={off ? palette.faint : palette.brand} />
                </Pressable>
              </View>
            );
          })}
        </Card>
        <Pressable accessibilityRole="button" onPress={reset} style={{ alignSelf: "center", minHeight: 48, justifyContent: "center", marginTop: spacing.md }}>
          <Text tone="muted">Reset to default</Text>
        </Pressable>
      </Screen>
    );
  }

  return (
    <Screen scroll padded contentStyle={{ paddingTop: spacing.md, paddingBottom: spacing["3xl"] }}>
      <Pressable accessibilityRole="button" onPress={startEdit} style={styles.customise}>
        <Feather name="sliders" size={14} color={palette.brand} />
        <Text variant="caption" style={{ color: palette.brand, fontWeight: fontWeight.semibold }}>Arrange modules</Text>
      </Pressable>
      {groups.filter((g) => g.items.length > 0).map((g) => (
        <View key={g.title} style={{ marginBottom: spacing.lg }}>
          <Text variant="caption" tone="faint" style={styles.groupTitle}>{g.title.toUpperCase()}</Text>
          <Card flat style={{ padding: 0, overflow: "hidden" }}>
            {g.items.map((it, i) => {
              const badge = it.key === "sync" && pending > 0 ? pending : 0;
              return (
                <Pressable
                  key={it.key}
                  accessibilityRole="button"
                  accessibilityLabel={badge ? `${it.label}, ${badge} pending` : it.label}
                  onPress={() => router.push(it.route as any)}
                  style={({ pressed }) => [styles.row, i < g.items.length - 1 && styles.divider, pressed && { backgroundColor: palette.surfaceSunken }]}
                >
                  <View style={[styles.icon, { backgroundColor: chip(it.key).bg }]}><Feather name={it.icon} size={17} color={chip(it.key).fg} /></View>
                  <Text variant="body" style={{ flex: 1, color: palette.ink }}>{it.label}</Text>
                  {badge ? (
                    <View style={styles.badge}><Text variant="caption" dense style={{ color: palette.white, fontWeight: fontWeight.bold }}>{badge}</Text></View>
                  ) : null}
                  <Feather name="chevron-right" size={16} color={palette.faint} />
                </Pressable>
              );
            })}
          </Card>
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  groupTitle: { letterSpacing: 0.6, marginBottom: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.lg },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
  icon: { width: 34, height: 34, borderRadius: radius.md, backgroundColor: palette.brandLight, alignItems: "center", justifyContent: "center" },
  customise: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-end", minHeight: 40, paddingHorizontal: spacing.sm, marginBottom: spacing.xs },
  editHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.xs },
  headBtn: { minHeight: 40, paddingHorizontal: spacing.md, justifyContent: "center", borderRadius: radius.pill },
  doneBtn: { backgroundColor: palette.brand },
  iconBtn: { width: 36, height: 44, alignItems: "center", justifyContent: "center" },
  badge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, backgroundColor: palette.warning, alignItems: "center", justifyContent: "center" },
});
