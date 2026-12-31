/**
 * Desktop alerts for CRM notifications (2026-11-20) — CLIENT-ONLY.
 *
 * While the CRM is open in any tab (focused, in the background or minimised),
 * every new notification pops a Chrome notification and plays a short chime.
 * No service worker and no push service: the bell polls, and this module
 * turns what it finds into an alert. (public/sw.js is a deliberate kill-switch;
 * alerts with the CRM closed would need real Web Push — a separate decision.)
 *
 *  - Permission: Chrome's "Allow notifications" prompt is asked from a click
 *    (`requestDesktopPermission`), never on page load — Chrome demotes sites
 *    that ask unprompted to its quiet, easily-missed prompt.
 *  - Preferences are per device (localStorage): pop-ups on/off, sound on/off.
 *    Both default ON.
 *  - Each notification alerts ONCE per device: its key goes into a seen list.
 *    Several open CRM tabs coordinate through the Web Locks API, so one alert
 *    — not one per tab. What was already there when the CRM first loaded on
 *    this device never alerts (`primeSeen`).
 *  - Sound is synthesised with Web Audio (no file to fetch). Browsers allow
 *    audio only after the person has interacted with the page, so the audio
 *    context is created/resumed on the first click or key press.
 */

export type AlertableNotification = {
  id: string;
  kind: string;
  title: string;
  body?: string | null;
  linkUrl?: string | null;
  severity: "info" | "success" | "warning" | "critical";
  readAt?: string | null;
  createdAt: string;
  meta?: Record<string, unknown> | null;
};

/** A task someone else assigned to me: its alert stays until acted on. */
export const isTaskAssigned = (n: Pick<AlertableNotification, "kind">) => n.kind === "task.assigned";

const PREFS_KEY = "aina:notif-alerts:v1";
const SEEN_KEY = "aina:notif-seen:v1";
const PRIMED_KEY = "aina:notif-primed:v1";
const SNOOZE_KEY = "aina:notif-prompt-snooze:v1";
const SEEN_MAX = 300;
/** More than this many at once → one summary pop-up instead of a stack. */
const MAX_POPUPS = 3;

export type AlertPrefs = { popups: boolean; sound: boolean };

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private window / blocked storage: alerts still work, they just may repeat */
  }
}

export function getAlertPrefs(): AlertPrefs {
  const p = read<Partial<AlertPrefs>>(PREFS_KEY, {});
  return { popups: p.popups !== false, sound: p.sound !== false };
}
export function setAlertPrefs(p: AlertPrefs) {
  write(PREFS_KEY, p);
}

export type PermissionState = "unsupported" | "default" | "granted" | "denied";
export function desktopPermission(): PermissionState {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission as PermissionState;
}

/** Ask Chrome for permission. Call from a click handler. */
export async function requestDesktopPermission(): Promise<PermissionState> {
  if (desktopPermission() === "unsupported") return "unsupported";
  try {
    const r = await Notification.requestPermission();
    return r as PermissionState;
  } catch {
    return desktopPermission();
  }
}

/** "Not now" on the in-app prompt: ask again after this many days. */
export function snoozePrompt(days = 7) {
  write(SNOOZE_KEY, Date.now() + days * 864e5);
}
export function promptSnoozed(): boolean {
  return read<number>(SNOOZE_KEY, 0) > Date.now();
}

// ── Sound ──────────────────────────────────────────────────────────────────

let audioCtx: AudioContext | null = null;

function ctx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  return audioCtx;
}

/** Create / resume the audio context on the first interaction, so a later chime is allowed. */
export function unlockAudioOnInteraction() {
  if (typeof window === "undefined") return () => {};
  const unlock = () => {
    const c = ctx();
    if (c && c.state === "suspended") void c.resume();
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
  return () => {
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
}

/** A soft two-note chime (~0.5 s). Critical notifications get a third, higher note. */
export function playChime(critical = false) {
  const c = ctx();
  if (!c) return;
  if (c.state === "suspended") void c.resume();
  const notes = critical ? [880, 1175, 1568] : [784, 1047];
  const t0 = c.currentTime + 0.02;
  notes.forEach((freq, i) => {
    const start = t0 + i * 0.16;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.35);
    osc.connect(gain).connect(c.destination);
    osc.start(start);
    osc.stop(start + 0.4);
  });
}

// ── Pop-ups ────────────────────────────────────────────────────────────────

/** The dedupe key: the birthday reminder keeps one id, so it is keyed per day. */
export function alertKey(n: AlertableNotification): string {
  return n.kind === "birthday_today" ? `${n.id}:${n.createdAt.slice(0, 10)}` : n.id;
}

function showPopup(n: AlertableNotification, onOpen: (n: AlertableNotification) => void) {
  try {
    const popup = new Notification(n.title, {
      body: n.body ?? undefined,
      icon: "/aina-logo.png",
      tag: alertKey(n), // a second tab showing the same one replaces, never stacks
      // Windows hides an ordinary pop-up after ~5 s; a task stays until clicked.
      requireInteraction: n.severity === "critical" || isTaskAssigned(n),
    });
    popup.onclick = () => {
      window.focus();
      onOpen(n);
      popup.close();
    };
  } catch {
    /* some browsers refuse page-level notifications; the in-app toast still shows */
  }
}

function showSummaryPopup(count: number, onOpenAll: () => void) {
  try {
    const popup = new Notification(`${count} new notifications`, { body: "Open the CRM to see them.", icon: "/aina-logo.png", tag: "aina-summary" });
    popup.onclick = () => {
      window.focus();
      onOpenAll();
      popup.close();
    };
  } catch {
    /* ignore */
  }
}

async function withAlertLock(fn: () => void | Promise<void>) {
  const locks = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (locks?.request) {
    await locks.request("aina-notif-alerts", async () => {
      await fn();
    });
  } else {
    await fn();
  }
}

/**
 * First run on this device: whatever is already in the list counts as seen,
 * so turning alerts on never replays a backlog.
 */
export function primeSeen(items: AlertableNotification[]) {
  if (read<boolean>(PRIMED_KEY, false)) return;
  write(SEEN_KEY, items.map(alertKey).slice(0, SEEN_MAX));
  write(PRIMED_KEY, true);
}

/** Has the bell taken its first look on this device? Team Chat waits for it, so the bell alone decides what is old. */
export const alertsPrimed = () => read<boolean>(PRIMED_KEY, false);

/** Pick the notifications that should alert now: unread and not yet alerted on this device. */
export function pickNewAlerts(items: AlertableNotification[], seen: string[]): AlertableNotification[] {
  const s = new Set(seen);
  return items.filter((n) => !n.readAt && !s.has(alertKey(n)));
}

/**
 * Alert for every new notification in `items` (the bell's latest fetch):
 * desktop pop-up when allowed and switched on, otherwise the in-app toast;
 * one chime per batch when sound is on.
 */
export async function alertNew(
  items: AlertableNotification[],
  handlers: {
    onOpen: (n: AlertableNotification) => void;
    onOpenAll: () => void;
    inAppToast: (n: AlertableNotification) => void;
    /** A task assigned to me: a card that stays on every CRM page until acted on. */
    taskCard?: (n: AlertableNotification) => void;
  },
  // Team Chat keeps its own list: hundreds of messages would push the bell's out, and old ones would alert again.
  seenKey: string = SEEN_KEY,
) {
  if (!read<boolean>(PRIMED_KEY, false)) {
    primeSeen(items);
    return;
  }
  await withAlertLock(() => {
    const seen = read<string[]>(seenKey, []);
    const fresh = pickNewAlerts(items, seen);
    if (!fresh.length) return;
    // Record first, so a slow pop-up never lets another tab alert the same ones.
    write(seenKey, [...fresh.map(alertKey), ...seen].slice(0, SEEN_MAX));

    const prefs = getAlertPrefs();
    const desktop = prefs.popups && desktopPermission() === "granted";
    if (desktop) {
      if (fresh.length > MAX_POPUPS) showSummaryPopup(fresh.length, handlers.onOpenAll);
      else fresh.forEach((n) => showPopup(n, handlers.onOpen));
    } else if (prefs.popups) {
      fresh.filter((n) => !(handlers.taskCard && isTaskAssigned(n))).slice(0, MAX_POPUPS).forEach(handlers.inAppToast);
    }
    // Alongside the desktop pop-up too: the card is still there when they come
    // back to the CRM from another tab, window or app.
    if (handlers.taskCard && prefs.popups) fresh.filter(isTaskAssigned).forEach(handlers.taskCard);
    if (prefs.sound) playChime(fresh.some((n) => n.severity === "critical"));
  });
}
