/**
 * Production app-state views. Every list/detail screen renders one of these when
 * it isn't showing data: loading, empty, search-empty, error, permission-denied,
 * network-error, session-expired. Consistent, animated, with a retry/CTA.
 */

import React from "react";
import { View, ActivityIndicator, StyleSheet } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { Feather } from "@expo/vector-icons";
import Svg, { Circle } from "react-native-svg";
import { palette, spacing } from "../../theme/tokens";
import { Text } from "../ui/Text";
import { Button } from "../ui/Button";

type FeatherName = React.ComponentProps<typeof Feather>["name"];

/**
 * The empty / error illustration: the icon on a soft disc in its colour, a
 * thin ring around it and three small confetti dots — friendlier than a grey
 * circle, and drawn in code (react-native-svg), so it needs no image files.
 */
function Illustration({ icon, color }: { icon: FeatherName; color: string }) {
  return (
    <View style={{ width: 120, height: 104, alignItems: "center", justifyContent: "center" }}>
      <Svg width={120} height={104} style={StyleSheet.absoluteFill}>
        <Circle cx={60} cy={52} r={46} fill={color} opacity={0.08} />
        <Circle cx={60} cy={52} r={34} fill={color} opacity={0.14} />
        <Circle cx={60} cy={52} r={46} stroke={color} strokeOpacity={0.25} strokeWidth={1} strokeDasharray="3 5" fill="none" />
        <Circle cx={14} cy={30} r={4} fill={palette.warning} opacity={0.7} />
        <Circle cx={106} cy={22} r={3} fill={palette.info} opacity={0.7} />
        <Circle cx={102} cy={86} r={5} fill={palette.violet} opacity={0.5} />
        <Circle cx={20} cy={84} r={2.5} fill={palette.success} opacity={0.7} />
      </Svg>
      <Feather name={icon} size={30} color={color} />
    </View>
  );
}

function StateView({
  icon,
  iconColor,
  title,
  message,
  actionLabel,
  onAction,
  primary,
}: {
  icon: FeatherName;
  iconColor?: string;
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  /** The action is the thing to do next (empty states), not a retry. */
  primary?: boolean;
}) {
  return (
    <Animated.View entering={FadeIn.duration(220)} style={styles.wrap}>
      <Illustration icon={icon} color={iconColor ?? palette.brand} />
      <Text variant="subtitle" center>
        {title}
      </Text>
      {message ? (
        <Text variant="body" tone="muted" center style={{ maxWidth: 300 }}>
          {message}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <View style={{ marginTop: spacing.sm }}>
          <Button label={actionLabel} variant={primary ? "primary" : "secondary"} size="sm" onPress={onAction} />
        </View>
      ) : null}
    </Animated.View>
  );
}

export function LoadingState({ label }: { label?: string }) {
  return (
    <View style={styles.wrap}>
      <ActivityIndicator size="large" color={palette.brand} />
      {label ? (
        <Text variant="body" tone="muted" center>
          {label}
        </Text>
      ) : null}
    </View>
  );
}

export function EmptyState({ title, message, actionLabel, onAction, icon = "inbox" }: { title: string; message?: string; actionLabel?: string; onAction?: () => void; icon?: FeatherName }) {
  return <StateView icon={icon} title={title} message={message} actionLabel={actionLabel} onAction={onAction} primary />;
}

export function SearchEmptyState({ query }: { query: string }) {
  return <StateView icon="search" iconColor={palette.info} title="No results" message={`Nothing matched “${query}”. Try a different term.`} />;
}

export function ErrorState({ message, onRetry }: { message?: string; onRetry?: () => void }) {
  return (
    <StateView
      icon="alert-triangle"
      iconColor={palette.danger}
      title="Something went wrong"
      message={message ?? "We couldn't load this. Please try again."}
      actionLabel={onRetry ? "Retry" : undefined}
      onAction={onRetry}
    />
  );
}

export function NetworkErrorState({ onRetry }: { onRetry?: () => void }) {
  return (
    <StateView
      icon="wifi-off"
      iconColor={palette.warning}
      title="No connection"
      message="Check your internet connection and try again."
      actionLabel={onRetry ? "Retry" : undefined}
      onAction={onRetry}
    />
  );
}

export function PermissionDeniedState() {
  return (
    <StateView
      icon="lock"
      iconColor={palette.muted}
      title="No access"
      message="You don't have permission to view this. Contact your administrator if you think this is a mistake."
    />
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing["3xl"], gap: spacing.md },
});
