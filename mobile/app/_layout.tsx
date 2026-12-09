/**
 * Root layout — wraps the whole app in the providers every screen needs:
 * gesture root (drawer + swipe), safe-area (with initial metrics so insets are
 * correct on the FIRST paint — no post-mount padding jump), the TanStack Query
 * cache (persisted to disk, so a cold start paints from the last good data),
 * crash reporting, localisation, and a one-time session hydration that decides
 * login vs app.
 *
 * Start-up: the native splash stays up while the session is read from the
 * keychain (milliseconds — a stored, unexpired session opens straight into the
 * app and is renewed in the background, see state/session.ts). Only when that
 * takes longer — an expired session being renewed over the network — does the
 * animated boot screen (logo, spinner, version) take over.
 *
 * Colours: the light / dark set and the firm's accent were fixed when
 * theme/tokens.ts was first imported (above every screen). The status bar, the
 * navigators' default colours and the native root background follow that.
 */

import "react-native-gesture-handler";
import React, { useEffect, useMemo } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { View, ActivityIndicator, StyleSheet, LogBox, Platform } from "react-native";

// Web preview only: react-native-web draws every pressable as an HTML <button>,
// so a call / WhatsApp button inside a tappable row trips React DOM's "<button>
// cannot contain a nested <button>" check. On the phone they are native views,
// where a button inside a tappable row is normal, and tapping works the same in
// both. The warning says nothing about the app, so the preview doesn't show it.
if (Platform.OS === "web") {
  LogBox.ignoreLogs([/cannot contain a nested/, /cannot be a descendant of/]);
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    const first = typeof args[0] === "string" ? args[0] : "";
    if (first.includes("cannot contain a nested") || first.includes("cannot be a descendant of")) return;
    origError(...args);
  };
}
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, initialWindowMetrics } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import Constants from "expo-constants";
import Animated, { FadeIn, FadeInDown, Easing, useSharedValue, useAnimatedStyle, withDelay, withTiming } from "react-native-reanimated";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { Stack, ThemeProvider, DarkTheme, DefaultTheme, type ErrorBoundaryProps } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import * as SystemUI from "expo-system-ui";
import { queryClient } from "../src/api/queryClient";
import { ME_KEY } from "../src/api/me";
import { createQueryPersister, shouldPersistQuery, CACHE_MAX_AGE_MS, CACHE_SCHEMA } from "../src/api/queryPersist";
import { initSentry, withSentry } from "../src/lib/sentry";
import { RootErrorBoundary } from "../src/components/ErrorBoundaries";
import { initI18n, setLanguage } from "../src/i18n";
import { useSession } from "../src/state/session";
import { usePrefs } from "../src/state/prefs";
import { setPushHandler } from "../src/push";
import { BrandLogo } from "../src/components/BrandLogo";
import { ToastHost } from "../src/components/ui/ToastHost";
import { Text } from "../src/components/ui/Text";
import { palette, spacing, fontWeight, colorScheme } from "../src/theme/tokens";

// Module-scope, once: crash reporting first so even a boot failure is reported.
initSentry();
initI18n("en");
setPushHandler();
// Hold the native splash until we know login vs app (hidden in RootLayout).
SplashScreen.preventAutoHideAsync().catch(() => {});
// The window behind every screen (seen during transitions and under the
// keyboard) — white would flash in dark mode.
SystemUI.setBackgroundColorAsync(palette.surfaceAlt).catch(() => {});

/** Navigators' own defaults (stack cards, headers, tab bar) in our colours. */
const NAV_THEME = {
  ...(colorScheme === "dark" ? DarkTheme : DefaultTheme),
  dark: colorScheme === "dark",
  colors: {
    ...(colorScheme === "dark" ? DarkTheme : DefaultTheme).colors,
    primary: palette.brand,
    background: palette.surfaceAlt,
    card: palette.surface,
    text: palette.ink,
    border: palette.line,
    notification: palette.danger,
  },
};

/** How long a cold start may sit on the native splash before the animated boot
 *  screen (with its spinner) explains the wait. */
const SPLASH_HOLD_MS = 600;

const VERSION = Constants.expoConfig?.version ?? "1.0.0";

function BootScreen() {
  // "Aina CRM" reveal: the wordmark fades up, then a red underline wipes in.
  const underline = useSharedValue(0);
  useEffect(() => {
    underline.value = withDelay(340, withTiming(1, { duration: 620, easing: Easing.out(Easing.cubic) }));
  }, []);
  const underlineStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: underline.value }], opacity: underline.value }));

  return (
    <View style={styles.splash}>
      <View style={styles.brandWrap}>
        <Animated.View entering={FadeIn.duration(420)}>
          <BrandLogo size={92} />
        </Animated.View>
        <Animated.Text entering={FadeInDown.delay(260).duration(520)} style={styles.wordmark}>Aina CRM</Animated.Text>
        <Animated.View style={[styles.underline, underlineStyle]} />
        <Animated.Text entering={FadeIn.delay(720).duration(400)} style={styles.tagline}>Your practice, in your pocket</Animated.Text>
      </View>
      <ActivityIndicator color={palette.brand} style={{ position: "absolute", bottom: 96 }} />
      <Text variant="caption" tone="faint" style={styles.version}>v{VERSION}</Text>
    </View>
  );
}

function RootLayout() {
  const status = useSession((s) => s.status);
  const hydrate = useSession((s) => s.hydrate);
  const language = usePrefs((s) => s.language);
  const prefsHydrated = usePrefs((s) => s.hydrated);
  const owner = useSession((s) => s.owner);
  const persister = useMemo(() => owner ? createQueryPersister(owner) : null, [owner]);
  // The app lock reads its preference from the same keychain; never paint the
  // signed-in app before it knows whether to cover it.
  const booting = status === "loading" || (status === "authed" && !prefsHydrated);

  useEffect(() => {
    if (!booting) { SplashScreen.hideAsync().catch(() => {}); return; }
    const t = setTimeout(() => SplashScreen.hideAsync().catch(() => {}), SPLASH_HOLD_MS);
    return () => clearTimeout(t);
  }, [booting]);

  useEffect(() => {
    hydrate();
    // Prefs are needed before login (language), not just inside the app shell.
    usePrefs.getState().hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (prefsHydrated) setLanguage(language);
  }, [prefsHydrated, language]);

  const content = <ThemeProvider value={NAV_THEME}>
    <StatusBar style={colorScheme === "dark" ? "light" : "dark"} />
    {booting ? <BootScreen /> : (
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.surfaceAlt } }}>
        <Stack.Screen name="index" /><Stack.Screen name="login" /><Stack.Screen name="(app)" />
      </Stack>
    )}
    <ToastHost />
  </ThemeProvider>;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        {owner && persister && status === "authed" ? <PersistQueryClientProvider
          key={owner}
          client={queryClient}
          persistOptions={{
            persister,
            maxAge: CACHE_MAX_AGE_MS,
            // A new app version invalidates the snapshot — shapes may have changed.
            buster: `${VERSION}.${CACHE_SCHEMA}.${owner}`,
            dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
          }}
          // The saved copy is on screen now. Anything older than its freshness
          // window refetches as its screen mounts; /api/me (capabilities and the
          // license gate) is refreshed on every start regardless.
          onSuccess={() => { queryClient.invalidateQueries({ queryKey: ME_KEY }).catch(() => {}); }}
        >
          {content}
        </PersistQueryClientProvider> : <QueryClientProvider client={queryClient}>{content}</QueryClientProvider>}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default withSentry(RootLayout);

/**
 * Last line of defence: a render crash in the root layout itself (every screen
 * also has its own boundary — see (app)/_layout.tsx). The user gets Try again /
 * Go home / Share details / Report problem, and the crash is recorded.
 */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  useEffect(() => {
    // A crash before the root layout hid the native splash must not leave it up.
    SplashScreen.hideAsync().catch(() => {});
  }, [props.error]);
  return <RootErrorBoundary {...props} />;
}

const styles = StyleSheet.create({
  splash: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: palette.surface },
  brandWrap: { alignItems: "center" },
  wordmark: { fontSize: 30, fontWeight: fontWeight.bold, color: palette.ink, letterSpacing: -0.5, marginTop: spacing.md },
  underline: { width: 92, height: 3, borderRadius: 2, backgroundColor: palette.brand, marginTop: spacing.sm },
  tagline: { fontSize: 13, color: palette.muted, marginTop: spacing.md },
  version: { position: "absolute", bottom: spacing.xl },
});
