/**
 * A short burst of confetti when real work is finished — a task completed, a
 * meeting marked done, a lead won. `celebrate("Lead won")` from anywhere; one
 * <CelebrationHost/> in the signed-in shell draws it. It never blocks a tap
 * (pointerEvents none), lasts ~1.6 s, and a second call while one is running
 * is ignored rather than stacked. Off when the phone asks for reduced motion.
 */
import React from "react";
import { View, StyleSheet, useWindowDimensions, AccessibilityInfo } from "react-native";
import Animated, { useSharedValue, useAnimatedStyle, withTiming, withDelay, Easing } from "react-native-reanimated";
import * as Haptics from "expo-haptics";
import { create } from "zustand";
import { palette } from "../theme/tokens";

const useCelebration = create<{ burst: number; label: string | null }>(() => ({ burst: 0, label: null }));
let lastAt = 0;

export function celebrate(label?: string) {
  const now = Date.now();
  if (now - lastAt < 1800) return;
  lastAt = now;
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  useCelebration.setState((s) => ({ burst: s.burst + 1, label: label ?? null }));
}

const COLORS = [palette.brand, palette.warning, palette.success, palette.info, palette.violet, palette.pink, palette.danger];
const PIECES = 28;

function Piece({ i, burst, width, height }: { i: number; burst: number; width: number; height: number }) {
  const t = useSharedValue(0);
  // Fixed per piece + burst, so a re-render never reshuffles a flight.
  const seed = React.useMemo(() => {
    const r = (n: number) => Math.abs(Math.sin((i + 1) * 9301 + burst * 49297 + n * 233)) % 1;
    return { x: r(1) * width, drift: (r(2) - 0.5) * 120, spin: (r(3) - 0.5) * 900, delay: r(4) * 220, size: 6 + r(5) * 6, round: r(6) > 0.6, color: COLORS[i % COLORS.length] };
  }, [i, burst, width]);
  React.useEffect(() => {
    t.value = 0;
    t.value = withDelay(seed.delay, withTiming(1, { duration: 1300, easing: Easing.out(Easing.quad) }));
  }, [burst]);
  const style = useAnimatedStyle(() => ({
    opacity: t.value === 0 ? 0 : 1 - Math.max(0, t.value - 0.75) * 4,
    transform: [
      { translateX: seed.x + seed.drift * t.value },
      { translateY: -20 + t.value * height * 0.75 },
      { rotate: `${seed.spin * t.value}deg` },
    ],
  }));
  return <Animated.View style={[styles.piece, { width: seed.size, height: seed.round ? seed.size : seed.size * 1.6, borderRadius: seed.round ? seed.size : 2, backgroundColor: seed.color }, style]} />;
}

export function CelebrationHost() {
  const { burst } = useCelebration();
  const { width, height } = useWindowDimensions();
  const [reduce, setReduce] = React.useState(false);
  const [visible, setVisible] = React.useState(false);
  React.useEffect(() => { AccessibilityInfo.isReduceMotionEnabled().then(setReduce).catch(() => {}); }, []);
  React.useEffect(() => {
    if (!burst || reduce) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 1800);
    return () => clearTimeout(t);
  }, [burst, reduce]);
  if (!visible) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {Array.from({ length: PIECES }, (_, i) => <Piece key={`${burst}-${i}`} i={i} burst={burst} width={width} height={height} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  piece: { position: "absolute", left: 0, top: 0 },
});
