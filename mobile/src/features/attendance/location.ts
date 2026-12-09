/**
 * The GPS stamp for a clock-in / clock-out. Coordinates only (no reverse
 * geocode — that was the slow half of the old check-in helper), so a punch
 * waits seconds, not half a minute. Every outcome is named, so the screen can
 * say WHY there is no location instead of silently punching without one.
 */

export type PunchLocation =
  | { ok: true; lat: number; lng: number; accuracy: number | null }
  | { ok: false; reason: "denied" | "off" | "timeout" | "unavailable" };

const FIX_WAIT_MS = 15_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  return Promise.race([p, new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms))]);
}

export async function getPunchLocation(): Promise<PunchLocation> {
  let Location: any;
  try {
    Location = require("expo-location");
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm?.status !== "granted") return { ok: false, reason: "denied" };

    if (typeof Location.hasServicesEnabledAsync === "function") {
      const on = await Location.hasServicesEnabledAsync().catch(() => true);
      if (on === false) return { ok: false, reason: "off" };
    }

    const fix = await withTimeout(
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy?.High ?? 4 }),
      FIX_WAIT_MS,
    );
    let pos: any = fix === "timeout" ? null : fix;
    // Indoors a fresh fix can take too long; a position from the last few
    // minutes is still the right place for a punch.
    if (!pos && typeof Location.getLastKnownPositionAsync === "function") {
      pos = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 }).catch(() => null);
    }
    const lat = pos?.coords?.latitude;
    const lng = pos?.coords?.longitude;
    if (typeof lat !== "number" || typeof lng !== "number") return { ok: false, reason: fix === "timeout" ? "timeout" : "unavailable" };
    const acc = pos?.coords?.accuracy;
    return { ok: true, lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), accuracy: typeof acc === "number" ? Math.round(acc) : null };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export const LOCATION_PROBLEM: Record<Exclude<PunchLocation, { ok: true }>["reason"], string> = {
  denied: "Location permission is off for Aina CRM. Allow it in your phone's settings, then try again.",
  off: "Your phone's location is turned off. Turn it on, then try again.",
  timeout: "Couldn't get a GPS fix. Step near a window or outside, then try again.",
  unavailable: "Couldn't read your location on this device.",
};

/** Google Maps link for a recorded punch. */
export function mapUrl(lat: unknown, lng: unknown): string | null {
  const a = Number(lat);
  const b = Number(lng);
  if (!isFinite(a) || !isFinite(b) || (a === 0 && b === 0)) return null;
  return `https://www.google.com/maps/search/?api=1&query=${a},${b}`;
}
