/**
 * Expo push delivery.
 *
 * Sends a notification to a set of users' registered mobile devices via Expo's
 * push service (https://docs.expo.dev/push-notifications/sending-notifications/).
 * No SDK dependency — the HTTP API is a simple JSON POST. We:
 *   - look up the user's live device tokens (tenant-scoped, disabled ones skipped)
 *   - chunk to Expo's 100-message limit
 *   - on a `DeviceNotRegistered` ticket, stamp `devices.disabled_at` so we stop
 *     sending to a token the OS has invalidated (uninstall / token rotation)
 *
 * `sendPush` holds no database connection while it talks to Expo; the
 * `send_push` workflow action runs inside its run's tx (`sendPushToUsers`).
 * Either way the reads are tenant-scoped, so nothing crosses firms.
 */

import { pushSafeData, pushSafeText } from "@/lib/push/scrub";
import { sql } from "drizzle-orm";
import { boundUuidArray } from "@/lib/sql/bound-array";
import { withTenant, type Tx } from "@/db/client";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const CHUNK_SIZE = 100;

export type PushPayload = {
  title: string;
  body?: string;
  /** Arbitrary data delivered to the app; we use `{ url }` for tap deep-links. */
  data?: Record<string, unknown>;
  /** "message" = team chat. On Android each kind has its own switch in the phone's settings. */
  kind?: "message" | "alert";
  /** Shown without a sound. */
  quiet?: boolean;
  /** Notifications with the same id sit together on the phone (one chat). */
  threadId?: string;
};

type DeviceRow = { id: string; expo_push_token: string; platform: string; app_version: string | null };

/** The app version that carries our own sound and creates the channels below (mobile/src/lib/push.ts). */
const OWN_SOUNDS_FROM = [1, 9, 2];
function hasOwnSounds(version: string | null): boolean {
  const v = (version ?? "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((v[i] ?? 0) !== OWN_SOUNDS_FROM[i]) return (v[i] ?? 0) > OWN_SOUNDS_FROM[i];
  return true;
}
/** The firm's sound (2027-01-01). An iPhone installed before that version may hold it too, and says so: "1.9.1+sound". */
const OWN_SOUND = "aina_alert.wav";

/** What Expo is asked to show on one phone. Pure. */
export function pushMessage(d: Pick<DeviceRow, "expo_push_token" | "platform" | "app_version">, payload: PushPayload) {
  const installed = hasOwnSounds(d.app_version);
  const own = installed || (d.platform === "ios" && !!d.app_version?.endsWith("+sound"));
  const message = payload.kind === "message";
  return {
    to: d.expo_push_token,
    // Scrubbed before it reaches Expo (lib/push/scrub.ts): no PAN, Aadhaar,
    // account / folio numbers, e-mails or rupee amounts on a lock screen.
    title: pushSafeText(payload.title),
    body: pushSafeText(payload.body),
    data: pushSafeData(payload.data as Record<string, unknown> | undefined),
    sound: payload.quiet ? null : own ? OWN_SOUND : "default",
    // Wakes a sleeping Android phone; a message a day old is no longer news.
    priority: "high",
    ttl: 86_400,
    interruptionLevel: payload.quiet ? "passive" : "active",
    ...(payload.threadId ? { threadId: payload.threadId } : {}),
    // Android shows nothing on a channel the app has not made, so only an app that makes them is told one.
    ...(d.platform === "android" && installed ? { channelId: payload.quiet ? "quiet" : message ? "messages" : "alerts" } : {}),
  };
}

/** Live (non-disabled) device tokens for these users in the current tenant. */
async function devicesForUsers(
  tx: Tx,
  tenantId: string,
  userIds: string[]
): Promise<DeviceRow[]> {
  if (!userIds.length) return [];
  const res = await tx.execute(sql`
    SELECT id, expo_push_token, platform, app_version
    FROM devices
    WHERE tenant_id = ${tenantId}
      AND disabled_at IS NULL
      AND user_id = ANY(${boundUuidArray(userIds)})
  `);
  return res.rows as DeviceRow[];
}

/** Stamp tokens dead so future sends skip them. */
async function disableDevices(tx: Tx, tenantId: string, deviceIds: string[]) {
  if (!deviceIds.length) return;
  await tx.execute(sql`
    UPDATE devices SET disabled_at = now(), updated_at = now()
    WHERE tenant_id = ${tenantId}
      AND id = ANY(${boundUuidArray(deviceIds)})
  `);
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export type PushResult = { targeted: number; sent: number; disabled: number };

/** Hands the messages to Expo. Never throws: a dead token or a network blip is normal, not an error. */
async function postToExpo(devices: DeviceRow[], payload: PushPayload): Promise<{ sent: number; dead: string[] }> {
  let sent = 0;
  const dead: string[] = [];
  for (const group of chunk(devices, CHUNK_SIZE)) {
    try {
      const res = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        signal: AbortSignal.timeout(10000),
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(group.map((d) => pushMessage(d, payload))),
      });
      const json: any = await res.json().catch(() => ({}));
      const tickets: any[] = Array.isArray(json?.data) ? json.data : [];
      // Tickets come back in the same order as the messages we sent.
      group.forEach((device, i) => {
        const ticket = tickets[i];
        if (ticket?.status === "ok") sent += 1;
        else if (ticket?.details?.error === "DeviceNotRegistered") dead.push(device.id);
        // Says why a phone stays silent (a missing Apple / Google key, say), without the token.
        else if (ticket?.details?.error || json?.errors) console.warn(`[push] refused for ${device.platform}: ${ticket?.details?.error ?? json?.errors?.[0]?.code}`);
      });
    } catch {
      // Network blip — leave tokens alone.
    }
  }
  return { sent, dead };
}

/** Deliver `payload` to every live phone of `userIds`, holding no transaction while sending. */
export async function sendPush(tenantId: string, userIds: string[], payload: PushPayload): Promise<PushResult> {
  const devices = await withTenant(tenantId, (tx) => devicesForUsers(tx, tenantId, Array.from(new Set(userIds))));
  if (!devices.length) return { targeted: 0, sent: 0, disabled: 0 };
  const { sent, dead } = await postToExpo(devices, payload);
  if (dead.length) await withTenant(tenantId, (tx) => disableDevices(tx, tenantId, dead));
  return { targeted: devices.length, sent, disabled: dead.length };
}

/** The same inside the caller's transaction (the workflow step, which must continue regardless). */
export async function sendPushToUsers(tx: Tx, tenantId: string, userIds: string[], payload: PushPayload): Promise<PushResult> {
  const devices = await devicesForUsers(tx, tenantId, Array.from(new Set(userIds)));
  if (!devices.length) return { targeted: 0, sent: 0, disabled: 0 };
  const { sent, dead } = await postToExpo(devices, payload);
  await disableDevices(tx, tenantId, dead);
  return { targeted: devices.length, sent, disabled: dead.length };
}
