/**
 * Global search — the "find this person fast" screen. Reachable from the search
 * icon in every tab header.
 *
 * Empty query: recent searches (chips), recently viewed, and "Go to" tiles.
 * Results group by Clients / Leads / Folios / SIPs with filter chips carrying
 * each count, and the typed text highlighted; folios and SIPs open their
 * owning client. Every row offers call + WhatsApp inline, because searching for
 * a client on a phone is almost always a prelude to ringing them.
 */

import React from "react";
import { View, Pressable, StyleSheet, ActivityIndicator, ScrollView } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { Screen } from "../../src/components/ui/Screen";
import { Card } from "../../src/components/ui/Card";
import { Text } from "../../src/components/ui/Text";
import { SearchBar } from "../../src/components/ui/SearchBar";
import { StatusPill } from "../../src/components/ui/StatusPill";
import { useSearch, countResults, MIN_QUERY, type SearchInvestor, type SearchLead, type SearchFolio, type SearchSip } from "../../src/features/search/api";
import { useRecentlyViewed } from "../../src/state/recentlyViewed";
import { useRecentSearches } from "../../src/state/recentSearches";
import { useTopBarColor } from "../../src/components/ui/topBar";
import { toneColors, type Tone } from "../../src/theme";
import { startCall } from "../../src/features/activities/callAndLog";
import { openWhatsApp } from "../../src/features/activities/whatsapp";
import { inr, initials, titleCase } from "../../src/lib/format";
import { spacing, palette, radius, fontWeight, TOUCH_MIN } from "../../src/theme/tokens";
import { asIcon } from "../../src/lib/icons";

/** Opens WhatsApp and records the touch on the client's timeline. */
const openWa = (phone: string | null | undefined, subject?: { type: "investor" | "lead"; id: string; name?: string | null }) =>
  openWhatsApp({ phone, subjectType: subject?.type, subjectId: subject?.id, name: subject?.name });
const money = (v: string | number | null | undefined) => { const n = Number(v ?? 0); return isFinite(n) && n > 0 ? inr(n) : null; };

type Kind = "all" | "investors" | "leads" | "folios" | "sips";
const KIND_META: Record<Exclude<Kind, "all">, { label: string; icon: React.ComponentProps<typeof Feather>["name"]; tone: Tone }> = {
  investors: { label: "Clients", icon: "users", tone: "violet" },
  leads: { label: "Leads", icon: "trending-up", tone: "brand" },
  folios: { label: "Folios", icon: "folder", tone: "info" },
  sips: { label: "SIPs", icon: "repeat", tone: "success" },
};
const GO_TO: { label: string; icon: React.ComponentProps<typeof Feather>["name"]; tone: Tone; route: string }[] = [
  { label: "Clients", icon: "users", tone: "violet", route: "/(app)/(tabs)/clients" },
  { label: "Leads", icon: "trending-up", tone: "brand", route: "/(app)/(tabs)/leads" },
  { label: "Tasks", icon: "check-square", tone: "warning", route: "/(app)/(tabs)/tasks" },
  { label: "Meetings", icon: "calendar", tone: "info", route: "/m/review-meetings" },
];

/** The typed text, bold in the firm's colour wherever it appears in a name. */
const HighlightCtx = React.createContext("");
function Hl({ text, style }: { text: string; style?: any }) {
  const term = React.useContext(HighlightCtx).trim();
  if (!term) return <Text variant="body" numberOfLines={1} style={style}>{text}</Text>;
  const i = text.toLowerCase().indexOf(term.toLowerCase());
  if (i < 0) return <Text variant="body" numberOfLines={1} style={style}>{text}</Text>;
  return (
    <Text variant="body" numberOfLines={1} style={style}>
      {text.slice(0, i)}
      <Text variant="body" style={{ color: palette.brand, fontWeight: fontWeight.bold }}>{text.slice(i, i + term.length)}</Text>
      {text.slice(i + term.length)}
    </Text>
  );
}

export default function GlobalSearch() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const bar = useTopBarColor();
  const [raw, setRaw] = React.useState("");
  const [q, setQ] = React.useState("");
  const [kind, setKind] = React.useState<Kind>("all");
  const recent = useRecentlyViewed((s) => s.items);
  const clearRecent = useRecentlyViewed((s) => s.clear);
  const { terms, add: addTerm, hydrate: hydrateTerms, clear: clearTerms } = useRecentSearches();
  React.useEffect(() => { hydrateTerms(); }, [hydrateTerms]);

  // Debounce: a phone keyboard fires fast, and each keystroke is 6 SQL queries.
  React.useEffect(() => {
    const t = setTimeout(() => setQ(raw), 250);
    return () => clearTimeout(t);
  }, [raw]);
  React.useEffect(() => { setKind("all"); }, [q]);

  const search = useSearch(q);
  const r = search.data;
  const term = q.trim();
  const searching = term.length >= MIN_QUERY;
  const total = countResults(r);
  // Opening a result remembers what was typed.
  const go = (route: string) => { if (searching) addTerm(term); router.push(route as any); };
  const openInvestor = (id: string) => go(`/m/investors/${id}`);
  const counts: Record<Exclude<Kind, "all">, number> = {
    investors: r?.investors.length ?? 0, leads: r?.leads.length ?? 0, folios: r?.folios.length ?? 0, sips: r?.sips.length ?? 0,
  };
  const kinds = (Object.keys(counts) as Exclude<Kind, "all">[]).filter((k) => counts[k] > 0);
  const show = (k: Exclude<Kind, "all">) => counts[k] > 0 && (kind === "all" || kind === k);

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      {/* Header: back + live search field, on the app's coloured bar */}
      <View style={[styles.bar, { paddingTop: insets.top + spacing.sm, backgroundColor: bar }]}>
        <Pressable onPress={() => router.back()} hitSlop={12} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="Back">
          <Feather name="chevron-left" size={26} color={palette.white} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <SearchBar value={raw} onChangeText={setRaw} placeholder="Name, mobile, PAN or folio" autoFocus />
        </View>
      </View>

      {/* Filter chips — only once there is something to filter */}
      {searching && total > 0 && kinds.length > 1 ? (
        <View style={styles.filterWrap}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
            <FilterChip label={`All ${total}`} active={kind === "all"} tone="neutral" onPress={() => setKind("all")} />
            {kinds.map((k) => (
              <FilterChip key={k} label={`${KIND_META[k].label} ${counts[k]}`} icon={KIND_META[k].icon} tone={KIND_META[k].tone} active={kind === k} onPress={() => setKind(k)} />
            ))}
          </ScrollView>
        </View>
      ) : null}

      <HighlightCtx.Provider value={searching ? term : ""}>
      <Screen scroll padded contentStyle={{ paddingTop: spacing.md, paddingBottom: spacing["3xl"] }}>
        {!searching ? (
          <>
            {terms.length > 0 ? (
              <>
                <SectionLabel text="RECENT SEARCHES" icon="clock" tone="info" action={{ label: "Clear", onPress: clearTerms }} />
                <View style={styles.termWrap}>
                  {terms.map((t) => (
                    <Pressable key={t} accessibilityRole="button" accessibilityLabel={`Search ${t}`} onPress={() => { setRaw(t); setQ(t); }} style={({ pressed }) => [styles.term, pressed && { opacity: 0.8 }]}>
                      <Feather name="search" size={12} color={palette.muted} />
                      <Text variant="caption" style={{ color: palette.ink70, fontWeight: fontWeight.semibold }} numberOfLines={1}>{t}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}

            {recent.length > 0 ? (
              <>
                <SectionLabel text="RECENTLY VIEWED" icon="eye" tone="violet" action={{ label: "Clear", onPress: () => { clearRecent(); } }} />
                <Card flat style={{ padding: 0, overflow: "hidden", marginBottom: spacing.lg }}>
                  {recent.map((it, i) => {
                    const client = it.type === "investor";
                    const tc = toneColors(client ? "violet" : "brand");
                    return (
                      <Pressable
                        key={`${it.type}-${it.id}`}
                        accessibilityRole="button"
                        style={({ pressed }) => [styles.row, i < recent.length - 1 && styles.divider, pressed && { backgroundColor: palette.surfaceSunken }]}
                        onPress={() => router.push(`/m/${client ? "investors" : "leads"}/${it.id}` as any)}
                      >
                        <Avatar name={it.name} tone={client ? palette.violet : palette.brand} />
                        <Text variant="body" style={{ flex: 1, color: palette.ink }} numberOfLines={1}>{it.name}</Text>
                        <View style={[styles.typePill, { backgroundColor: tc.bg }]}><Text style={{ color: tc.fg, fontSize: 11, fontWeight: fontWeight.semibold }}>{client ? "Client" : "Lead"}</Text></View>
                        <Feather name="chevron-right" size={16} color={palette.faint} />
                      </Pressable>
                    );
                  })}
                </Card>
              </>
            ) : null}

            <SectionLabel text="GO TO" icon="compass" tone="brand" />
            <View style={styles.goGrid}>
              {GO_TO.map((g) => {
                const tc = toneColors(g.tone);
                return (
                  <View key={g.label} style={styles.goCell}>
                    <Pressable accessibilityRole="button" onPress={() => router.push(g.route as any)} style={({ pressed }) => [styles.goTile, pressed && { opacity: 0.85 }]}>
                      <View style={[styles.iconCircle, { backgroundColor: tc.bg, width: 38, height: 38 }]}><Feather name={g.icon} size={17} color={tc.fg} /></View>
                      <Text variant="caption" style={{ color: palette.ink, fontWeight: fontWeight.semibold }}>{g.label}</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>

            {terms.length === 0 && recent.length === 0 ? (
              <Hint icon="search" text="Search clients, leads, folios and SIPs by name, mobile, PAN or folio number." />
            ) : null}
          </>
        ) : search.isLoading ? (
          <View style={{ paddingTop: spacing["2xl"], alignItems: "center" }}><ActivityIndicator color={palette.brand} /></View>
        ) : search.isError && !r ? (
          <Hint icon="wifi-off" text="Couldn't search right now. Check your connection and try again." />
        ) : total === 0 ? (
          <Hint icon="search" text={`No matches for "${term}". Try a mobile number, PAN or part of the name.`} />
        ) : (
          <>
            {show("investors") ? (
              <Group kind="investors" count={counts.investors}>
                {r!.investors.map((it, i) => (
                  <InvestorRow key={it.id} it={it} last={i === r!.investors.length - 1} onOpen={() => openInvestor(it.id)} />
                ))}
              </Group>
            ) : null}

            {show("leads") ? (
              <Group kind="leads" count={counts.leads}>
                {r!.leads.map((it, i) => (
                  <LeadRow key={it.id} it={it} last={i === r!.leads.length - 1} onOpen={() => go(`/m/leads/${it.id}`)} />
                ))}
              </Group>
            ) : null}

            {show("folios") ? (
              <Group kind="folios" count={counts.folios}>
                {r!.folios.map((it, i) => <FolioRow key={it.id} it={it} last={i === r!.folios.length - 1} onOpen={() => it.investor_id && openInvestor(it.investor_id)} />)}
              </Group>
            ) : null}

            {show("sips") ? (
              <Group kind="sips" count={counts.sips}>
                {r!.sips.map((it, i) => <SipRow key={it.id} it={it} last={i === r!.sips.length - 1} onOpen={() => it.investor_id && openInvestor(it.investor_id)} />)}
              </Group>
            ) : null}
          </>
        )}
      </Screen>
      </HighlightCtx.Provider>
    </View>
  );
}

function FilterChip({ label, icon, tone, active, onPress }: { label: string; icon?: React.ComponentProps<typeof Feather>["name"]; tone: Tone; active: boolean; onPress: () => void }) {
  const tc = toneColors(tone);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.chip, active ? { backgroundColor: palette.brand, borderColor: palette.brand } : { backgroundColor: palette.surface }]}
    >
      {icon ? <Feather name={icon} size={13} color={active ? palette.white : tc.fg} /> : null}
      <Text variant="caption" style={{ color: active ? palette.white : palette.ink70, fontWeight: fontWeight.semibold }}>{label}</Text>
    </Pressable>
  );
}

// ── Rows ──
function InvestorRow({ it, last, onOpen }: { it: SearchInvestor; last: boolean; onOpen: () => void }) {
  const sub = [it.pan_display, it.phone].filter(Boolean).join(" · ");
  return (
    <View style={[styles.row, !last && styles.divider]}>
      <Avatar name={it.name} tone={palette.violet} />
      <Pressable style={{ flex: 1, minHeight: 44, justifyContent: "center" }} onPress={onOpen} accessibilityRole="button">
        <Hl text={it.name} />
        {sub ? <Text variant="caption" tone="muted" numberOfLines={1}>{sub}</Text> : null}
      </Pressable>
      {it.segment_tag ? <StatusPill label={titleCase(it.segment_tag)} tone="neutral" size="sm" dot={false} /> : null}
      <Actions phone={it.phone} onCall={() => startCall({ subjectType: "investor", subjectId: it.id, name: it.name, phone: it.phone ?? "" })} onOpen={onOpen} subject={{ type: "investor", id: it.id, name: it.name }} />
    </View>
  );
}

function LeadRow({ it, last, onOpen }: { it: SearchLead; last: boolean; onOpen: () => void }) {
  const sub = [it.stage ? titleCase(it.stage) : null, it.phone].filter(Boolean).join(" · ");
  return (
    <View style={[styles.row, !last && styles.divider]}>
      <Avatar name={it.name} tone={palette.brand} />
      <Pressable style={{ flex: 1, minHeight: 44, justifyContent: "center" }} onPress={onOpen} accessibilityRole="button">
        <Hl text={it.name} />
        {sub ? <Text variant="caption" tone="muted" numberOfLines={1}>{sub}</Text> : null}
      </Pressable>
      <Actions phone={it.phone} onCall={() => startCall({ subjectType: "lead", subjectId: it.id, name: it.name, phone: it.phone ?? "" })} onOpen={onOpen} subject={{ type: "lead", id: it.id, name: it.name }} />
    </View>
  );
}

function FolioRow({ it, last, onOpen }: { it: SearchFolio; last: boolean; onOpen: () => void }) {
  const aum = money(it.aum);
  return (
    <Pressable style={[styles.row, !last && styles.divider]} onPress={onOpen} accessibilityRole="button">
      <View style={[styles.iconCircle, { backgroundColor: palette.brandLight }]}><Feather name="folder" size={15} color={palette.brand} /></View>
      <View style={{ flex: 1 }}>
        <Hl text={String(it.folio_number ?? "")} />
        <Text variant="caption" tone="muted" numberOfLines={1}>{[it.investor_name, it.amc_name].filter(Boolean).join(" · ") || "—"}</Text>
      </View>
      {aum ? <Text variant="caption" style={{ color: palette.ink, fontWeight: fontWeight.semibold }}>{aum}</Text> : null}
      <Feather name="chevron-right" size={16} color={palette.faint} />
    </Pressable>
  );
}

function SipRow({ it, last, onOpen }: { it: SearchSip; last: boolean; onOpen: () => void }) {
  const amt = money(it.amount);
  return (
    <Pressable style={[styles.row, !last && styles.divider]} onPress={onOpen} accessibilityRole="button">
      <View style={[styles.iconCircle, { backgroundColor: palette.successBg }]}><Feather name="repeat" size={15} color={palette.success} /></View>
      <View style={{ flex: 1 }}>
        <Hl text={it.scheme_name ?? "SIP"} />
        <Text variant="caption" tone="muted" numberOfLines={1}>{[it.investor_name, it.status ? titleCase(it.status) : null].filter(Boolean).join(" · ") || "—"}</Text>
      </View>
      {amt ? <Text variant="caption" style={{ color: palette.ink, fontWeight: fontWeight.semibold }}>{amt}</Text> : null}
      <Feather name="chevron-right" size={16} color={palette.faint} />
    </Pressable>
  );
}

// ── Bits ──
function Actions({ phone, onCall, onOpen, subject }: { phone?: string | null; onCall: () => void; onOpen: () => void; subject?: { type: "investor" | "lead"; id: string; name?: string | null } }) {
  if (!phone) return <Pressable onPress={onOpen} style={styles.iconBtnPlain} accessibilityRole="button" accessibilityLabel={`Open ${subject?.name ?? ""}`.trim()}><Feather name="chevron-right" size={16} color={palette.faint} /></Pressable>;
  return (
    <View style={{ flexDirection: "row", gap: spacing.sm }}>
      <Pressable onPress={onCall} hitSlop={6} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel={`Call ${subject?.name ?? ""}`.trim()}><Feather name="phone" size={15} color={palette.brand} /></Pressable>
      <Pressable onPress={() => openWa(phone, subject)} hitSlop={6} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel={`WhatsApp ${subject?.name ?? ""}`.trim()}><Feather name="message-circle" size={15} color={palette.success} /></Pressable>
    </View>
  );
}
function Avatar({ name, tone }: { name: string; tone: string }) {
  return <View style={[styles.avatar, { backgroundColor: tone }]}><Text style={{ color: palette.white, fontWeight: fontWeight.bold, fontSize: 12 }}>{initials(name)}</Text></View>;
}
function SectionLabel({ text, icon, tone = "neutral", action }: { text: string; icon?: React.ComponentProps<typeof Feather>["name"]; tone?: Tone; action?: { label: string; onPress: () => void } }) {
  const tc = toneColors(tone);
  return (
    <View style={styles.label}>
      {icon ? <View style={[styles.labelIcon, { backgroundColor: tc.bg }]}><Feather name={icon} size={12} color={tc.fg} /></View> : null}
      <Text variant="caption" style={{ flex: 1, letterSpacing: 0.6, color: palette.ink70, fontWeight: fontWeight.semibold }}>{text}</Text>
      {action ? (
        <Pressable accessibilityRole="button" onPress={action.onPress} hitSlop={10} style={{ minHeight: 32, justifyContent: "center" }}>
          <Text variant="caption" style={{ color: palette.brand, fontWeight: fontWeight.semibold }}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
function Group({ kind, count, children }: { kind: Exclude<Kind, "all">; count: number; children: React.ReactNode }) {
  const m = KIND_META[kind];
  return (
    <>
      <SectionLabel text={`${m.label.toUpperCase()} · ${count}`} icon={m.icon} tone={m.tone} />
      <Card flat style={{ padding: 0, overflow: "hidden", marginBottom: spacing.lg }}>{children}</Card>
    </>
  );
}
function Hint({ icon, text }: { icon: string; text: string }) {
  return (
    <View style={{ alignItems: "center", paddingTop: spacing["2xl"], gap: spacing.md }}>
      <View style={[styles.iconCircle, { width: 48, height: 48, backgroundColor: palette.surfaceSunken }]}><Feather name={asIcon(icon)} size={20} color={palette.faint} /></View>
      <Text variant="body" tone="muted" style={{ textAlign: "center" }}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  filterWrap: { backgroundColor: palette.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
  filters: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  chip: { flexDirection: "row", alignItems: "center", gap: 5, height: 32, paddingHorizontal: 12, borderRadius: radius.pill, borderWidth: 1, borderColor: palette.line },
  label: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.sm },
  labelIcon: { width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  termWrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginBottom: spacing.lg },
  term: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%", height: 34, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.line },
  typePill: { borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 },
  goGrid: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -4, marginBottom: spacing.lg },
  goCell: { width: "25%", padding: 4 },
  goTile: { alignItems: "center", gap: 6, paddingVertical: spacing.md, borderRadius: radius.md, backgroundColor: palette.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: palette.line },
  backBtn: { width: TOUCH_MIN, height: TOUCH_MIN, justifyContent: "center", alignItems: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.lg },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
  avatar: { width: 34, height: 34, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  iconCircle: { width: 34, height: 34, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  iconBtn: { width: 40, height: 40, borderRadius: radius.pill, backgroundColor: palette.surfaceSunken, alignItems: "center", justifyContent: "center" },
  iconBtnPlain: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
});
