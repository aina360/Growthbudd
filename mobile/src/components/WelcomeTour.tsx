/**
 * The first time someone opens the app: three swipeable cards — Home, swiping
 * a row to call / WhatsApp, and the + button — then out of the way for good.
 * Shown once per account on this phone (stored like recently viewed); Skip on
 * every card. Settings can show it again with `resetWelcomeTour()`.
 */
import React from "react";
import { View, Modal, ScrollView, Pressable, StyleSheet, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { Feather } from "@expo/vector-icons";
import { create } from "zustand";
import { Text } from "./ui/Text";
import { GradientFill, shade } from "./ui/Gradient";
import { useBrand } from "../theme/brand";
import { toneColors } from "../theme";
import { palette, spacing, radius, fontWeight } from "../theme/tokens";
import { storageGet, storageSet } from "../lib/storage";
import { getAccountScope, onAccountChange } from "../lib/accountScope";

const key = (owner: string) => `welcome_tour_v1.${owner}`;
const useTour = create<{ open: boolean }>(() => ({ open: false }));

/** Show the tour again (e.g. from Settings → Help). */
export function resetWelcomeTour() {
  const { owner } = getAccountScope();
  if (owner) storageSet(key(owner), "").catch(() => {});
  useTour.setState({ open: true });
}

type Icon = React.ComponentProps<typeof Feather>["name"];
const CARDS: { icon: Icon; tone: "brand" | "success" | "violet"; title: string; body: string; chips: { icon: Icon; text: string }[] }[] = [
  {
    icon: "home", tone: "brand", title: "Your day, on Home",
    body: "Clock in from the top card, see today's work in My day, and tap the cake for birthdays.",
    chips: [{ icon: "log-in", text: "Clock in" }, { icon: "activity", text: "My day" }, { icon: "gift", text: "Birthdays" }],
  },
  {
    icon: "phone-call", tone: "success", title: "Swipe to call",
    body: "In Clients and Leads, swipe a row right to call or left for WhatsApp. Swipe a task right to complete it.",
    chips: [{ icon: "chevrons-right", text: "Call" }, { icon: "chevrons-left", text: "WhatsApp" }, { icon: "check", text: "Done" }],
  },
  {
    icon: "plus", tone: "violet", title: "Add anything with +",
    body: "The + button on Home adds a task, lead, client or meeting in a few taps.",
    chips: [{ icon: "check-square", text: "Task" }, { icon: "user-plus", text: "Lead" }, { icon: "calendar", text: "Meeting" }],
  },
];

export function WelcomeTour() {
  const { open } = useTour();
  const { brand } = useBrand();
  const { width } = useWindowDimensions();
  const cardW = Math.min(width - 32, 420);
  const [page, setPage] = React.useState(0);
  const scroller = React.useRef<ScrollView>(null);

  React.useEffect(() => {
    let live = true;
    const check = () => {
      const { owner } = getAccountScope();
      if (!owner) return;
      storageGet(key(owner)).then((v) => { if (live && !v) { setPage(0); useTour.setState({ open: true }); } }).catch(() => {});
    };
    check();
    const off = onAccountChange(check);
    return () => { live = false; off(); };
  }, []);

  const close = () => {
    const { owner } = getAccountScope();
    if (owner) storageSet(key(owner), "seen").catch(() => {});
    useTour.setState({ open: false });
  };
  const go = (i: number) => { setPage(i); scroller.current?.scrollTo({ x: i * cardW, animated: true }); };
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / cardW);
    if (i !== page && i >= 0 && i < CARDS.length) setPage(i);
  };
  const last = page === CARDS.length - 1;

  if (!open) return null;
  return (
    <Modal transparent animationType="fade" visible onRequestClose={close}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { width: cardW }]}>
          <ScrollView
            ref={scroller}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onScroll={onScroll}
            scrollEventThrottle={32}
          >
            {CARDS.map((c, i) => {
              const tc = toneColors(c.tone);
              const top = c.tone === "brand" ? brand : tc.fg;
              return (
                <View key={i} style={{ width: cardW }}>
                  <View style={styles.art}>
                    <GradientFill from={top} to={shade(top, -0.35)} />
                    <View style={[styles.blob, { width: 150, height: 150, right: -40, top: -50 }]} />
                    <View style={[styles.blob, { width: 80, height: 80, left: -20, bottom: -30 }]} />
                    <View style={styles.bigIcon}><Feather name={c.icon} size={34} color={top} /></View>
                    <View style={styles.chips}>
                      {c.chips.map((ch) => (
                        <View key={ch.text} style={styles.chip}>
                          <Feather name={ch.icon} size={12} color={palette.white} />
                          <Text style={styles.chipTxt}>{ch.text}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                  <View style={styles.body}>
                    <Text style={styles.title}>{c.title}</Text>
                    <Text tone="muted" style={{ textAlign: "center", lineHeight: 21 }}>{c.body}</Text>
                  </View>
                </View>
              );
            })}
          </ScrollView>

          <View style={styles.dots}>
            {CARDS.map((_, i) => (
              <Pressable key={i} accessibilityRole="button" accessibilityLabel={`Card ${i + 1}`} onPress={() => go(i)} hitSlop={8}>
                <View style={[styles.dot, i === page && { width: 20, backgroundColor: brand }]} />
              </Pressable>
            ))}
          </View>

          <View style={styles.actions}>
            {!last ? (
              <Pressable accessibilityRole="button" onPress={close} style={styles.skip}><Text tone="muted" style={{ fontWeight: fontWeight.semibold }}>Skip</Text></Pressable>
            ) : <View style={styles.skip} />}
            <Pressable
              accessibilityRole="button"
              onPress={() => (last ? close() : go(page + 1))}
              style={({ pressed }) => [styles.next, { backgroundColor: brand }, pressed && { opacity: 0.85 }]}
            >
              <Text style={{ color: palette.white, fontWeight: fontWeight.bold }}>{last ? "Let's go" : "Next"}</Text>
              <Feather name={last ? "check" : "arrow-right"} size={16} color={palette.white} />
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.55)", alignItems: "center", justifyContent: "center", padding: 16 },
  sheet: { backgroundColor: palette.surface, borderRadius: radius.lg + 6, overflow: "hidden", paddingBottom: spacing.lg },
  art: { height: 190, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  blob: { position: "absolute", borderRadius: 999, backgroundColor: "rgba(255,255,255,0.1)" },
  bigIcon: { width: 76, height: 76, borderRadius: 38, backgroundColor: palette.white, alignItems: "center", justifyContent: "center" },
  chips: { flexDirection: "row", gap: 6, marginTop: 16 },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(255,255,255,0.2)", borderRadius: 999, paddingHorizontal: 10, height: 26 },
  chipTxt: { color: palette.white, fontSize: 12, fontWeight: fontWeight.semibold },
  body: { paddingHorizontal: spacing.xl, paddingTop: spacing.lg, gap: 6, alignItems: "center", minHeight: 120 },
  title: { fontSize: 20, fontWeight: fontWeight.bold, color: palette.ink, textAlign: "center" },
  dots: { flexDirection: "row", justifyContent: "center", gap: 6, marginTop: spacing.sm },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: palette.line },
  actions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.lg, marginTop: spacing.lg },
  skip: { minHeight: 44, minWidth: 64, justifyContent: "center" },
  next: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, paddingHorizontal: 22, minHeight: 46 },
});
