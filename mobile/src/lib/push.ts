/**
 * Push notifications — register this device's Expo push token so the server can
 * send a morning briefing ("3 meetings, 5 follow-ups today") and alerts.
 *
 * Everything is guarded and best-effort. Remote push requires a DEVELOPMENT
 * BUILD with an EAS projectId configured (Expo Go dropped remote push in SDK 53+,
 * and web has no Expo push); until then this silently no-ops rather than throwing.
 * The moment a dev build exists, registration starts working with no code change.
 */

import { Platform } from "react-native";
import { storageGet, storageSet } from "./storage";
import { PUSH_TOKEN_KEY } from "../config";
import { registerDevice } from "../api";
import { isExpoGo } from "../push";
import { getAccountScope } from "./accountScope";

let configured = false;
/** `${account}:${expoToken}` registered with the server during THIS launch. */
const registered = new Set<string>();

/** Install the foreground-notification handler once (safe on every platform). */
export function configurePushHandler(): void {
  if (configured) return;
  configured = true;
  // Expo Go (SDK 53+) throws while initialising expo-notifications — see src/push.ts.
  if (isExpoGo || Platform.OS === "web") return;
  try {
    const Notifications = require("expo-notifications");
    Notifications.setNotificationHandler({
      // In the foreground the in-app NotificationPopup shows it (with the chime
      // here); an OS banner on top of that card would show it twice.
      handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
    });
  } catch {
    /* module unavailable — nothing to configure */
  }
}

/** Called when a push lands while the app is open (no-op on web / Expo Go). */
export function addForegroundPushListener(cb: () => void): { remove: () => void } {
  if (isExpoGo || Platform.OS === "web") return { remove: () => {} };
  try {
    const Notifications = require("expo-notifications");
    const sub = Notifications.addNotificationReceivedListener(() => cb());
    return { remove: () => sub?.remove?.() };
  } catch {
    return { remove: () => {} };
  }
}

/**
 * Ask permission, obtain the Expo push token, and register it with the backend.
 * Call after sign-in. No-ops on web, in Expo Go (SDK 53+), or without an EAS
 * projectId — returns null in all those cases.
 */
export async function registerForPush(sessionToken: string): Promise<string | null> {
  if (Platform.OS === "web" || isExpoGo) return null;
  let Notifications: any;
  let Constants: any;
  try {
    Notifications = require("expo-notifications");
    Constants = require("expo-constants").default;
  } catch {
    return null;
  }

  try {
    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== "granted") {
      const req = await Notifications.requestPermissionsAsync();
      status = req.status;
    }
    if (status !== "granted") return null;

    // Android needs a channel for notifications to display.
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "Default",
        importance: Notifications.AndroidImportance?.DEFAULT ?? 3,
      }).catch(() => {});
    }

    // projectId is required for a token; absent without EAS/a dev build.
    const projectId = Constants?.expoConfig?.extra?.eas?.projectId ?? Constants?.easConfig?.projectId;
    if (!projectId) return null;

    const tokenResp = await Notifications.getExpoPushTokenAsync({ projectId });
    const expoPushToken = tokenResp?.data;
    if (!expoPushToken) return null;

    // Register once per launch per account (a token refresh re-runs this effect).
    // The token is remembered — for sign-out's unregister — only once the server
    // has it: a failed POST used to be cached as done, so that phone never
    // received a push again.
    const owner = getAccountScope().owner ?? "";
    const key = `${owner}:${expoPushToken}`;
    if (registered.has(key)) return expoPushToken;
    const ok = await registerDevice(sessionToken, {
      expoPushToken,
      platform: Platform.OS === "ios" ? "ios" : "android",
      deviceName: Constants?.deviceName ?? undefined,
      appVersion: Constants?.expoConfig?.version ?? undefined,
    });
    if (!ok) return null;
    registered.add(key);
    if ((await storageGet(PUSH_TOKEN_KEY)) !== expoPushToken) await storageSet(PUSH_TOKEN_KEY, expoPushToken);
    return expoPushToken;
  } catch {
    // Any failure (Expo Go, no projectId, network) is non-fatal.
    return null;
  }
}

/** The last figure put on the app icon this launch — skips repeat native calls. */
let lastBadge: number | null = null;

/**
 * The app-icon badge = the unread notifications count (0 clears it). Best-effort:
 * no-op on web and in Expo Go; Android shows it only on launchers that support
 * badges, and iOS only once the user allowed notifications.
 */
export async function setAppBadgeCount(count: number): Promise<void> {
  if (Platform.OS === "web" || isExpoGo) return;
  const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  if (n === lastBadge) return;
  try {
    const Notifications = require("expo-notifications");
    await Notifications.setBadgeCountAsync(n);
    lastBadge = n;
  } catch {
    /* module unavailable or badge not permitted — nothing to show */
  }
}
