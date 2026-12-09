/**
 * Authenticated shell. A native STACK is the parent navigator: its base screen
 * is the bottom-tab group, and every module screen (/m/*, search, sync,
 * notifications) PUSHES on top with the platform transition + iOS swipe-back —
 * the tabs never swallow push animations (a drawer used to own every screen, which
 * made all navigation snap with no motion). Guards against a lost session.
 */

import React from "react";
import { Redirect, Stack, useRouter } from "expo-router";
import { useSession } from "../../src/state/session";
import { addNotificationTapListener, getInitialNotificationUrl } from "../../src/push";
import { toMobileRoute } from "../../src/features/command-center/api";
import { useApplyTenantBrand } from "../../src/features/settings/api";
import { CallLogPrompt } from "../../src/features/activities/CallLogPrompt";
import { watchSimCalls } from "../../src/features/activities/simCallSync";
import { OfflineBanner } from "../../src/components/ui/OfflineBanner";
import { AppLock } from "../../src/components/AppLock";
import { LicenseGate } from "../../src/components/LicenseGate";
import { useRecentlyViewed } from "../../src/state/recentlyViewed";
import { configurePushHandler, registerForPush, setAppBadgeCount } from "../../src/lib/push";
import { AppBadgeSync } from "../../src/features/notifications/AppBadgeSync";
import { NotificationPopup } from "../../src/features/notifications/NotificationPopup";
import { CelebrationHost } from "../../src/components/Celebration";
import { WelcomeTour } from "../../src/components/WelcomeTour";
import { useOfflineQueue, watchConnectivityAndFlush } from "../../src/lib/offlineQueue";
import { usePrefs } from "../../src/state/prefs";
import { palette } from "../../src/theme/tokens";
import { ScreenErrorBoundary, SafeSection } from "../../src/components/ErrorBoundaries";

/** A crash in the shell itself (outside any one screen) — caught here, not at the root. */
export const ErrorBoundary = ScreenErrorBoundary;

// Deep links into /m/* land with the tab group as the back anchor, so
// the first back press goes Home instead of exiting the app.
export const unstable_settings = { initialRouteName: "(tabs)" };

/** The push that cold-started the app is acted on ONCE per launch — the OS keeps
 *  returning it, so signing out and back in used to replay an old tap. */
let initialPushHandled = false;

/** Push payloads carry a web path ("/dashboard/tasks/…") or a full URL; map
 *  it to the native route, or null when this app has no screen for it. */
function routeFromPush(url: string): string | null {
  try {
    // Keep the query: /dashboard/tasks?approval=mine opens the approvals view.
    const path = /^https?:\/\//i.test(url) ? (() => { const u = new URL(url); return u.pathname + u.search; })() : url;
    if (path.startsWith("/m/")) return path;
    return toMobileRoute(path);
  } catch {
    return null;
  }
}

export default function AppLayout() {
  const router = useRouter();
  const status = useSession((s) => s.status);
  const owner = useSession((s) => s.owner);
  const autoLogCalls = usePrefs((s) => s.autoLogCalls);
  React.useEffect(() => status === "authed" && autoLogCalls ? watchSimCalls() : undefined, [status, owner, autoLogCalls]);
  // A tapped notification should land on the thing it's about — both when the
  // app is already running and when the tap cold-started it.
  React.useEffect(() => {
    if (status !== "authed") return;
    const go = (url: string) => { const r = routeFromPush(url); if (r) router.push(r as any); };
    const sub = addNotificationTapListener(go);
    if (!initialPushHandled) {
      initialPushHandled = true;
      getInitialNotificationUrl().then((u) => { if (u) go(u); }).catch(() => {});
    }
    return () => sub.remove();
  }, [status, router]);
  // Apply the firm's brand colour app-wide (and live whenever the theme is saved).
  useApplyTenantBrand();
  // Restore the recently-viewed rail once per authenticated session.
  const hydrate = useRecentlyViewed((s) => s.hydrate);
  React.useEffect(() => {
    if (status === "authed") hydrate();
  }, [status, hydrate]);
  // Register for push notifications (best-effort; no-ops until a dev build exists).
  // Once per signed-in account per launch — not again when the cold start's
  // background renewal swaps the token (the device is the same device).
  React.useEffect(() => {
    configurePushHandler();
    const current = useSession.getState().token;
    if (status === "authed" && current) registerForPush(current);
  }, [status, owner]);
  // Restore any writes made while offline and replay them the moment we're back.
  React.useEffect(() => {
    if (status !== "authed") return;
    useOfflineQueue.getState().hydrate().then(() => useOfflineQueue.getState().flush()).catch(() => {});
    return watchConnectivityAndFlush();
  }, [status, owner]);
  // Device preferences (e.g. auto-log calls) must be loaded before the first
  // call returns, or the very first call would use the default instead.
  React.useEffect(() => { usePrefs.getState().hydrate(); }, []);
  // Signed out: the icon must not keep the last account's unread count.
  React.useEffect(() => { if (status !== "authed") void setAppBadgeCount(0); }, [status]);
  if (status !== "authed") return <Redirect href="/login" />;

  return (
    <>
      <Stack
        // Every screen below (tabs, /m/*, search, sync…) gets its OWN boundary:
        // one bad record replaces that screen only; back / tabs keep working.
        unstable_screenErrorBoundary={ScreenErrorBoundary}
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: palette.surfaceAlt },
        }}
      >
        <Stack.Screen name="(tabs)" />
      </Stack>
      {/* App-icon badge = unread notifications (cleared when all are read). */}
      <SafeSection fallback={null}><AppBadgeSync /></SafeSection>
      {/* Semi-automatic call logging — prompts to log a call on return to the app. */}
      <SafeSection fallback={null}><CallLogPrompt /></SafeSection>
      <SafeSection fallback={null}><OfflineBanner /></SafeSection>
      {/* A new notification while the app is open drops in from the top. */}
      <SafeSection fallback={null}><NotificationPopup /></SafeSection>
      {/* Confetti when work is finished (celebrate()). */}
      <SafeSection fallback={null}><CelebrationHost /></SafeSection>
      {/* First open on this phone: three cards, then never again. */}
      <SafeSection fallback={null}><WelcomeTour /></SafeSection>
      {/* A lapsed firm sees only Billing and Sync — the web dashboard's rule. */}
      <LicenseGate />
      {/* Biometric gate (opt-in, App preferences) — last so it paints over everything. */}
      <AppLock />
    </>
  );
}
