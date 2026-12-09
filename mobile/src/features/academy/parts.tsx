/**
 * Small Academy pieces shared by the three screens: lesson text with its one
 * inline mark, the track icon, a progress ring and the lesson's status mark.
 */

import React, { type ComponentProps } from "react";
import { View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { Feather } from "@expo/vector-icons";
import { Text, type TextProps } from "../../components/ui/Text";
import { palette, fontWeight } from "../../theme/tokens";
import { richParts, type LessonProgress, type TrackIconName } from "./api";

type FeatherName = ComponentProps<typeof Feather>["name"];

/** The web's lucide icons, as the nearest Feather glyph. */
const ICONS: Record<TrackIconName, FeatherName> = {
  Compass: "compass",
  TrendingUp: "trending-up",
  LayoutGrid: "grid",
  Settings: "settings",
  Handshake: "users",
  Cog: "tool",
  Building2: "briefcase",
  Shield: "shield",
  ShieldCheck: "shield",
};

export function TrackIcon({ icon, size = 20 }: { icon: TrackIconName; size?: number }) {
  return (
    <View style={{ width: size + 20, height: size + 20, borderRadius: 10, backgroundColor: palette.brandLight, alignItems: "center", justifyContent: "center" }}>
      <Feather name={ICONS[icon] ?? "compass"} size={size} color={palette.brandDark} />
    </View>
  );
}

/** Lesson text: `**bold**` drawn bold, the rest as given. */
export function Rich({ text, ...rest }: { text: string } & TextProps) {
  return (
    <Text {...rest}>
      {richParts(text).map((p, i) => (p.bold ? <Text key={i} style={{ fontWeight: fontWeight.semibold, color: palette.ink }}>{p.text}</Text> : p.text))}
    </Text>
  );
}

/** `done` of `total` as a ring, green when complete. */
export function ProgressRing({ done, total, size = 44 }: { done: number; total: number; size?: number }) {
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  const pct = total ? Math.min(1, done / total) : 0;
  return (
    <View style={{ width: size, height: size }} accessible accessibilityLabel={`${done} of ${total} lessons passed`}>
      <Svg width={size} height={size} style={{ transform: [{ rotate: "-90deg" }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={5} stroke={palette.surfaceSunken} />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={5}
          strokeLinecap="round"
          stroke={pct >= 1 ? palette.success : palette.brand}
          strokeDasharray={`${c} ${c}`}
          strokeDashoffset={c * (1 - pct)}
        />
      </Svg>
      <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}>
        <Text variant="caption" dense style={{ color: palette.ink, fontWeight: fontWeight.semibold }}>{done}/{total}</Text>
      </View>
    </View>
  );
}

/** Passed ✓ · started ◉ · not started ○ — the track page's marks. */
export function LessonMark({ p }: { p: LessonProgress | undefined }) {
  if (p?.passed) return <Feather name="check-circle" size={20} color={palette.success} accessibilityLabel="Passed" />;
  if (p) return <Feather name="disc" size={20} color={palette.brand} accessibilityLabel="Started" />;
  return <Feather name="circle" size={20} color={palette.faint} accessibilityLabel="Not started" />;
}
