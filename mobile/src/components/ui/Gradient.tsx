/**
 * A soft diagonal gradient behind a card's content (react-native-svg, so it
 * works on Android, iOS and web without another native module). Put it as the
 * FIRST child of a View with `overflow: "hidden"` and a borderRadius.
 */
import React from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, Stop, Rect } from "react-native-svg";

let seq = 0;

export function GradientFill({ from, to, angle = "diagonal" }: { from: string; to: string; angle?: "diagonal" | "horizontal" | "vertical" }) {
  const id = React.useMemo(() => `g${++seq}`, []);
  const [x2, y2] = angle === "horizontal" ? ["1", "0"] : angle === "vertical" ? ["0", "1"] : ["1", "1"];
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2={x2} y2={y2}>
            <Stop offset="0" stopColor={from} />
            <Stop offset="1" stopColor={to} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

/** Darken (amount < 0) or lighten (amount > 0) a #RRGGBB colour, -1…1. */
export function shade(hex: string, amount: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) =>
    Math.round(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount),
  );
  return `#${ch.map((c) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, "0")).join("")}`;
}
