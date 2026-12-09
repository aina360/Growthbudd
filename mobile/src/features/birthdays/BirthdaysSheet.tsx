/**
 * The header cake opens this: client birthdays in three tabs, as on the web
 * (Past · Today · Tomorrow), opening on whichever has people (Today first).
 * Today's rows carry "Send wish" — WhatsApp with the web's greeting, logged on
 * the client's timeline. A row opens the client. Below them, this week's
 * investment anniversaries (from My day's touchpoints) with their own wish —
 * Home's separate "This week · wish your clients" list was folded in here.
 * "Wish all" sends the firm's APPROVED birthday template to everyone left on
 * Today, one dispatch() each (consent + compliance gate), after a confirm.
 */
import React from "react";
import { View, Pressable, StyleSheet, ScrollView, Alert } from "react-native";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { BottomSheet } from "../../components/ui/BottomSheet";
import { Segmented } from "../../components/ui/Segmented";
import { Text } from "../../components/ui/Text";
import { toast } from "../../lib/toast";
import { openWhatsApp } from "../activities/whatsapp";
import { palette, spacing, radius, fontWeight } from "../../theme/tokens";
import { toneColors } from "../../theme";
import { useBirthdays, pickBirthdayTemplate, wishText, birthdayLabel, anniversaryText, type BirthdayBucket, type BirthdayItem } from "./api";
import { useMyDay, type Touchpoint } from "../dashboard/api";
import { useInvestorTemplates } from "../investors/api";
import { api } from "../../api/client";


/** This week's investment anniversaries — My day's touchpoints, soonest first. */
export function useAnniversaries(): Touchpoint[] {
  const md = useMyDay();
  return (md.data?.touchpoints ?? []).filter((t) => t.kind === "anniversary").sort((a, b) => a.days_until - b.days_until);
}
const whenLabel = (d: number) => (d === 0 ? "Today" : d === 1 ? "Tomorrow" : `in ${d} days`);

export function BirthdaysSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const router = useRouter();
  const { data, isLoading, isError, refetch } = useBirthdays();
  const [tab, setTab] = React.useState<BirthdayBucket | null>(null);
  const [wished, setWished] = React.useState<Set<string>>(new Set());
  const annivs = useAnniversaries();
  const [sending, setSending] = React.useState(false);

  const b = data ?? { today: [], tomorrow: [], past: [] };
  const firstWithPeople: BirthdayBucket = b.today.length ? "today" : b.tomorrow.length ? "tomorrow" : b.past.length ? "past" : "today";
  const current = tab ?? firstWithPeople;
  const rows = b[current];

  React.useEffect(() => { if (!visible) setTab(null); }, [visible]);

  // Templates are firm-wide; any of today's clients reads the list.
  const tpls = useInvestorTemplates(b.today[0]?.id ?? "", visible && b.today.length > 0);
  const tpl = pickBirthdayTemplate(Array.isArray(tpls.data) ? tpls.data : tpls.data?.templates);
  const pending = b.today.filter((it) => !wished.has(it.id));

  const wishAll = () => {
    if (!tpl || !pending.length) return;
    const how = tpl.channel === "whatsapp" ? "WhatsApp" : "email";
    Alert.alert(
      `Wish ${pending.length} ${pending.length === 1 ? "client" : "clients"}?`,
      `Sends "${tpl.name}" by ${how} to everyone on Today. Clients who opted out are skipped.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Send",
          onPress: async () => {
            setSending(true);
            let sent = 0, skipped = 0;
            const done = new Set(wished);
            for (const it of pending) {
              try {
                await api.post(`/api/investors/${it.id}/dispatch`, { channel: tpl.channel, templateKey: tpl.key });
                sent++; done.add(it.id);
              } catch { skipped++; }
            }
            setWished(done);
            setSending(false);
            if (sent) toast.success(`Wished ${sent}${skipped ? ` · ${skipped} skipped` : ""}`);
            else toast.error("None sent — check consent and mobile numbers");
          },
        },
      ],
    );
  };

  const openClient = (it: BirthdayItem) => {
    onClose();
    router.push(`/m/investors/${it.id}` as any);
  };

  const wish = (it: BirthdayItem) => {
    const ok = openWhatsApp({ phone: it.waPhone, text: wishText(it.name), subjectType: "investor", subjectId: it.id, name: it.name, purpose: "Birthday wish" });
    if (!ok) return toast.error("No mobile number on file");
    setWished((s) => new Set(s).add(it.id));
  };

  const wishAnniv = (t: Touchpoint) => {
    const ok = openWhatsApp({ phone: t.whatsapp_phone || t.phone, text: anniversaryText(t.name, t.years), subjectType: "investor", subjectId: t.id, name: t.name ?? "Client", purpose: "Anniversary wish" });
    if (!ok) return toast.error("No mobile number on file");
    setWished((s) => new Set(s).add(`a:${t.id}`));
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} title={annivs.length ? "Birthdays & anniversaries" : "Birthdays"}>
      <Segmented<BirthdayBucket>
        options={[
          { key: "past", label: `Past (${b.past.length})` },
          { key: "today", label: `Today (${b.today.length})` },
          { key: "tomorrow", label: `Tomorrow (${b.tomorrow.length})` },
        ]}
        value={current}
        onChange={setTab}
      />

      {current === "today" && tpl && pending.length > 1 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Wish all ${pending.length} clients`}
          disabled={sending}
          onPress={wishAll}
          style={[styles.wishAll, sending && { opacity: 0.6 }]}
        >
          <Feather name="gift" size={15} color={palette.white} />
          <Text style={{ color: palette.white, fontWeight: fontWeight.bold }}>{sending ? "Sending…" : `Wish all ${pending.length}`}</Text>
        </Pressable>
      ) : null}

      {isLoading ? (
        <Text variant="body" tone="muted" style={styles.empty}>Loading…</Text>
      ) : isError ? (
        <Pressable accessibilityRole="button" onPress={() => refetch()} style={styles.empty}>
          <Text variant="body" tone="danger">Couldn't load birthdays.</Text>
          <Text tone="brand" style={{ marginTop: 4 }}>Try again</Text>
        </Pressable>
      ) : rows.length === 0 ? (
        <View style={styles.empty}>
          <Feather name="gift" size={20} color={palette.faint} />
          <Text variant="body" tone="muted" style={{ marginTop: spacing.sm }}>
            {current === "today" ? "No birthdays today." : current === "tomorrow" ? "No birthdays tomorrow." : "No birthdays in the last 30 days."}
          </Text>
        </View>
      ) : (
        <ScrollView style={{ maxHeight: 420, marginTop: spacing.sm }} nestedScrollEnabled>
          {rows.map((it, i) => (
            <View key={it.id} style={[styles.row, i < rows.length - 1 && styles.divider]}>
              <Pressable accessibilityRole="link" style={{ flex: 1, minHeight: 44, justifyContent: "center" }} onPress={() => openClient(it)}>
                <Text variant="body" numberOfLines={1} style={{ fontWeight: fontWeight.semibold }}>{it.name}</Text>
                <Text variant="caption" tone="muted">
                  {[birthdayLabel(it.dob), it.turning ? (current === "past" ? `turned ${it.turning}` : `turns ${it.turning}`) : null].filter(Boolean).join(" · ")}
                </Text>
              </Pressable>
              {current === "today" ? (
                wished.has(it.id) ? (
                  <View style={styles.wished}><Feather name="check" size={14} color={toneColors("success").fg} /><Text variant="caption" style={{ color: toneColors("success").fg }}>Wished</Text></View>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Send birthday wish to ${it.name}`}
                    disabled={!it.waPhone}
                    onPress={() => wish(it)}
                    style={[styles.wishBtn, !it.waPhone && { opacity: 0.45 }]}
                  >
                    <Feather name="message-circle" size={14} color={toneColors("success").fg} />
                    <Text variant="caption" style={{ color: toneColors("success").fg, fontWeight: fontWeight.semibold }}>{it.waPhone ? "Send wish" : "No mobile"}</Text>
                  </Pressable>
                )
              ) : null}
            </View>
          ))}
        </ScrollView>
      )}

      {annivs.length ? (
        <View style={{ marginTop: spacing.lg }}>
          <View style={styles.annHead}>
            <View style={[styles.annIcon, { backgroundColor: toneColors("success").bg }]}><Feather name="award" size={13} color={toneColors("success").fg} /></View>
            <Text variant="caption" style={{ letterSpacing: 0.5, color: palette.ink70, fontWeight: fontWeight.semibold }}>INVESTMENT ANNIVERSARIES · THIS WEEK</Text>
          </View>
          {annivs.map((t, i) => {
            const phone = t.whatsapp_phone || t.phone;
            return (
              <View key={t.id} style={[styles.row, i < annivs.length - 1 && styles.divider]}>
                <Pressable accessibilityRole="link" style={{ flex: 1, minHeight: 44, justifyContent: "center" }} onPress={() => { onClose(); router.push(`/m/investors/${t.id}` as any); }}>
                  <Text variant="body" numberOfLines={1} style={{ fontWeight: fontWeight.semibold }}>{t.name ?? "Client"}</Text>
                  <Text variant="caption" tone="muted">{[t.years ? `${t.years} ${t.years === 1 ? "year" : "years"}` : null, whenLabel(t.days_until)].filter(Boolean).join(" · ")}</Text>
                </Pressable>
                {wished.has(`a:${t.id}`) ? (
                  <View style={styles.wished}><Feather name="check" size={14} color={toneColors("success").fg} /><Text variant="caption" style={{ color: toneColors("success").fg }}>Wished</Text></View>
                ) : (
                  <Pressable accessibilityRole="button" accessibilityLabel={`Send anniversary wish to ${t.name ?? "client"}`} disabled={!phone} onPress={() => wishAnniv(t)} style={[styles.wishBtn, !phone && { opacity: 0.45 }]}>
                    <Feather name="message-circle" size={14} color={toneColors("success").fg} />
                    <Text variant="caption" style={{ color: toneColors("success").fg, fontWeight: fontWeight.semibold }}>{phone ? "Send wish" : "No mobile"}</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </View>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  empty: { alignItems: "center", paddingVertical: spacing.xl },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.lineSoft },
  wishBtn: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: toneColors("success").bg },
  annHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.xs },
  annIcon: { width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  wishAll: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 44, borderRadius: radius.pill, backgroundColor: toneColors("success").fg, marginTop: spacing.md },
  wished: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36, paddingHorizontal: spacing.sm },
});
