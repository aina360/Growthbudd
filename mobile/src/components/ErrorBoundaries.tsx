/**
 * Error boundaries — so one bad record never blanks the app.
 *
 *  - `ScreenErrorBoundary`: the friendly full-screen fallback. The (app)
 *    layout passes it to its Stack as `unstable_screenErrorBoundary`, so EVERY
 *    screen below it (tabs, /m/*, search, sync…) gets its own boundary: a crash
 *    replaces that one screen, the tab bar / back button keep working, and
 *    "Try again" re-mounts it with fresh data. Also exported as the root and
 *    layout `ErrorBoundary`.
 *  - `SafeSection`: wrap a card / section / overlay so a throw inside it shows a
 *    small "Couldn't show this" row (or nothing, `fallback={null}`) instead of
 *    taking the screen down.
 *
 *      import { SafeSection } from "@/components/ErrorBoundaries"; // src/components/ErrorBoundaries
 *      <SafeSection label="Holdings"><HoldingsCard … /></SafeSection>
 *      <SafeSection fallback={null}><OptionalBanner /></SafeSection>
 *
 * Every catch is recorded (lib/crashLog.ts): message, stack, component stack and
 * route, which the user can share or file as a bug report from the fallback.
 *
 * Built from RN primitives + Text only — anything fancier could be the thing
 * that just crashed.
 */

import React from "react";
import { View, Pressable, StyleSheet, Share, ScrollView } from "react-native";
import { Feather } from "@expo/vector-icons";
import { router, usePathname, type ErrorBoundaryProps } from "expo-router";
import { queryClient } from "../api/queryClient";
import { api } from "../api/client";
import { palette, spacing, radius, fontWeight, TOUCH_MIN } from "../theme/tokens";
import { Text } from "./ui/Text";
import { recordError, crashReportText, crashReportSubject, type CrashEntry } from "../lib/crashLog";

function useSafePathname(): string | null {
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    return usePathname() ?? null;
  } catch {
    return null;
  }
}

/** Fresh data on the way back. The crashed screen is unmounted, so its
 *  queries are INACTIVE: their cached (possibly persisted) copy is dropped, or
 *  the re-mount would paint the very data that broke it. Screens still mounted
 *  keep theirs (marked stale); the session's `me` is never touched. */
function staleAll() {
  try {
    queryClient.removeQueries({ type: "inactive", predicate: (q) => q.queryKey[0] !== "me" });
    void queryClient.invalidateQueries({ refetchType: "none" });
  } catch { /* never the second crash */ }
}

async function shareEntry(entry: CrashEntry | null) {
  if (!entry) return;
  try { await Share.share({ message: crashReportText(entry) }); } catch { /* sheet dismissed */ }
}

type ReportState = "idle" | "sending" | "sent" | "failed";

async function fileReport(entry: CrashEntry): Promise<boolean> {
  try {
    await api.post("/api/support/tickets", {
      subject: crashReportSubject(entry),
      description: crashReportText(entry).slice(0, 5000),
      category: "bug",
      priority: "normal",
    });
    return true;
  } catch {
    return false;
  }
}

function LinkButton({ label, icon, onPress, disabled }: { label: string; icon: React.ComponentProps<typeof Feather>["name"]; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [styles.link, pressed && { opacity: 0.6 }, disabled && { opacity: 0.5 }]}
    >
      <Feather name={icon} size={15} color={palette.brandDark} />
      <Text style={{ color: palette.brandDark, fontWeight: fontWeight.medium }}>{label}</Text>
    </Pressable>
  );
}

function ErrorView({ error, onRetry, where, showHome = true }: { error: unknown; onRetry: () => void; where: string; showHome?: boolean }) {
  const route = useSafePathname();
  const [entry, setEntry] = React.useState<CrashEntry | null>(null);
  const [report, setReport] = React.useState<ReportState>("idle");

  React.useEffect(() => {
    setEntry(recordError(error, { where, route }));
    setReport("idle");
  }, [error, where, route]);

  const goHome = () => {
    try { router.replace("/(app)/(tabs)/home"); } catch { /* not mounted yet */ }
    staleAll();
    setTimeout(onRetry, 0);
  };

  const sendReport = async () => {
    if (!entry || report === "sending" || report === "sent") return;
    setReport("sending");
    setReport((await fileReport(entry)) ? "sent" : "failed");
  };

  const message = error instanceof Error ? error.message : String(error ?? "");

  return (
    <ScrollView style={{ flex: 1, backgroundColor: palette.surfaceAlt }} contentContainerStyle={styles.screen}>
      <View style={styles.iconWrap}>
        <Feather name="alert-triangle" size={28} color={palette.warning} />
      </View>
      <Text variant="title" center style={{ marginTop: spacing.lg }}>Something went wrong</Text>
      <Text variant="body" tone="muted" center style={{ marginTop: spacing.sm, maxWidth: 320 }}>
        This screen couldn't be shown. Your data is safe.
      </Text>
      {__DEV__ && message ? <Text variant="caption" tone="danger" center style={{ marginTop: spacing.md }} selectable>{message}</Text> : null}

      <Pressable
        onPress={() => { staleAll(); onRetry(); }}
        style={({ pressed }) => [styles.primary, { backgroundColor: palette.brand }, pressed && { opacity: 0.85 }]}
        accessibilityRole="button"
      >
        <Feather name="refresh-cw" size={16} color={palette.white} />
        <Text style={{ color: palette.white, fontWeight: fontWeight.semibold }}>Try again</Text>
      </Pressable>
      {showHome ? (
        <Pressable onPress={goHome} style={({ pressed }) => [styles.secondary, pressed && { opacity: 0.7 }]} accessibilityRole="button">
          <Feather name="home" size={16} color={palette.ink} />
          <Text style={{ color: palette.ink, fontWeight: fontWeight.semibold }}>Go home</Text>
        </Pressable>
      ) : null}

      <View style={styles.links}>
        <LinkButton label="Share details" icon="share-2" onPress={() => void shareEntry(entry)} disabled={!entry} />
        <LinkButton
          label={report === "sent" ? "Reported" : report === "sending" ? "Sending…" : report === "failed" ? "Report failed — retry" : "Report problem"}
          icon={report === "sent" ? "check" : "send"}
          onPress={() => void sendReport()}
          disabled={!entry || report === "sending" || report === "sent"}
        />
      </View>
    </ScrollView>
  );
}

/** expo-router boundary for one screen (and the root / layouts). */
export function ScreenErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return <ErrorView error={error} onRetry={() => { void retry(); }} where="screen" />;
}

/** Root boundary: same view, labelled so a report says where it was caught. */
export function RootErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return <ErrorView error={error} onRetry={() => { void retry(); }} where="root" />;
}

// ─── SafeSection ────────────────────────────────────────────────────────────

interface SafeSectionProps {
  children?: React.ReactNode;
  /** Names the section in the fallback ("Couldn't show Holdings") and in reports. */
  label?: string;
  /** Replace the default compact fallback; pass `null` to render nothing. */
  fallback?: React.ReactNode;
  /** When any of these change, a caught section tries again by itself
   *  (e.g. pass the query's `dataUpdatedAt`). */
  resetKeys?: readonly unknown[];
}

interface SafeSectionState { error: unknown; attempt: number }

function keysChanged(a?: readonly unknown[], b?: readonly unknown[]) {
  if (a === b) return false;
  if (!a || !b || a.length !== b.length) return true;
  return a.some((v, i) => !Object.is(v, b[i]));
}

export class SafeSection extends React.Component<SafeSectionProps, SafeSectionState> {
  state: SafeSectionState = { error: undefined, attempt: 0 };

  static getDerivedStateFromError(error: unknown): Partial<SafeSectionState> {
    return { error: error ?? new Error("Unknown render error") };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    recordError(error, { where: `section${this.props.label ? `:${this.props.label}` : ""}`, componentStack: info?.componentStack ?? null });
  }

  componentDidUpdate(prev: SafeSectionProps) {
    if (this.state.error !== undefined && keysChanged(prev.resetKeys, this.props.resetKeys)) this.reset();
  }

  reset = () => this.setState((s) => ({ error: undefined, attempt: s.attempt + 1 }));

  render() {
    if (this.state.error === undefined) {
      return <React.Fragment key={this.state.attempt}>{this.props.children}</React.Fragment>;
    }
    if (this.props.fallback !== undefined) return this.props.fallback;
    return (
      <View style={styles.section} accessibilityRole="alert">
        <Feather name="alert-circle" size={16} color={palette.warning} />
        <Text variant="caption" tone="muted" style={{ flex: 1 }} numberOfLines={2}>
          {this.props.label ? `Couldn't show ${this.props.label}` : "Couldn't show this section"}
        </Text>
        <Pressable onPress={() => { staleAll(); this.reset(); }} hitSlop={8} accessibilityRole="button" style={styles.sectionBtn}>
          <Text variant="caption" style={{ color: palette.brandDark, fontWeight: fontWeight.semibold }}>Retry</Text>
        </Pressable>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: spacing["2xl"] },
  iconWrap: { width: 64, height: 64, borderRadius: 32, backgroundColor: palette.warningBg, alignItems: "center", justifyContent: "center" },
  primary: {
    marginTop: spacing.xl, minHeight: TOUCH_MIN, minWidth: 200, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center",
    paddingHorizontal: spacing["2xl"], borderRadius: radius.md,
  },
  secondary: {
    marginTop: spacing.md, minHeight: TOUCH_MIN, minWidth: 200, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center",
    backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.line, paddingHorizontal: spacing["2xl"], borderRadius: radius.md,
  },
  links: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: spacing.lg, marginTop: spacing.xl },
  link: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.sm },
  section: {
    flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.md, marginVertical: spacing.xs,
    borderRadius: radius.md, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.line,
  },
  sectionBtn: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.sm },
});
