"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, AlertTriangle, CheckCircle2, Info, AlertOctagon, Cake, Volume2, VolumeX, BellRing, BellOff } from "lucide-react";
import { Tooltip } from "@/components/ui/Tooltip";
import { notify } from "@/components/ui/Toast";
import { DesktopAlertsPrompt } from "./DesktopAlertsPrompt";
import { TaskAssignedCards, type TaskCard } from "./TaskAssignedCards";
import {
  alertNew,
  desktopPermission,
  getAlertPrefs,
  playChime,
  requestDesktopPermission,
  setAlertPrefs,
  unlockAudioOnInteraction,
  type AlertPrefs,
  type PermissionState,
} from "@/lib/notifications/desktop-alerts";

type Notification = {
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

/** Where a task-assigned notice leads: the task itself when it names one. */
function taskHref(n: Notification): string {
  const id = typeof n.meta?.task_id === "string" ? n.meta.task_id : null;
  return id && /^[0-9a-f-]{36}$/i.test(id) ? `/dashboard/tasks/${id}` : n.linkUrl || "/dashboard/tasks?view=assigned_to_me";
}

const SEVERITY = {
  info: { icon: Info, color: "text-blue-600" },
  success: { icon: CheckCircle2, color: "text-emerald-600" },
  warning: { icon: AlertTriangle, color: "text-amber-600" },
  critical: { icon: AlertOctagon, color: "text-destructive" },
} as const;

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  // Tasks someone else just assigned to me — cards that wait until acted on.
  const [taskCards, setTaskCards] = useState<TaskCard[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();
  // Desktop alerts (lib/notifications/desktop-alerts.ts): read after mount.
  const [prefs, setPrefs] = useState<AlertPrefs>({ popups: true, sound: true });
  const [permission, setPermission] = useState<PermissionState>("unsupported");
  useEffect(() => {
    setPrefs(getAlertPrefs());
    setPermission(desktopPermission());
    return unlockAudioOnInteraction();
  }, []);

  const markRead = useCallback((id: string) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return; // the birthday reminder is not a stored row
    fetch("/api/notifications/mark-read", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: [id] }),
    }).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (!res.ok) return;
      const j = await res.json();
      const list: Notification[] = j.notifications ?? [];
      setItems(list);
      setUnread(j.unreadCount ?? 0);
      // A card whose notice was read elsewhere (the bell, another tab) goes.
      const unreadIds = new Set(list.filter((n) => !n.readAt).map((n) => n.id));
      setTaskCards((cs) => cs.filter((c) => unreadIds.has(c.id)));
      // Pop-up + chime for anything new since this device last alerted.
      void alertNew(list, {
        onOpen: (n) => {
          markRead(n.id);
          router.push(n.kind === "task.assigned" ? taskHref(n as Notification) : n.linkUrl || "/dashboard/notifications");
        },
        onOpenAll: () => router.push("/dashboard/notifications"),
        inAppToast: (n) => notify.info(n.body ?? "", n.title),
        taskCard: (n) =>
          setTaskCards((cs) =>
            cs.some((c) => c.id === n.id)
              ? cs
              : [...cs, { id: n.id, title: n.title, body: n.body, href: taskHref(n as Notification), urgent: n.severity === "warning" || n.severity === "critical" }],
          ),
      });
    } catch {
      /* transient — the next poll retries */
    }
  }, [markRead, router]);

  // Background poll: every 30s while the tab is in front, every 60s behind
  // (Chrome runs background timers at most once a minute anyway). A hidden
  // tab keeps polling now — that is what lets a pop-up and a sound reach
  // someone working in another window. Coming back to the tab catches up at
  // once, and opening the panel refetches (below).
  useEffect(() => {
    void load();
    let last = Date.now();
    const i = setInterval(() => {
      const gap = document.hidden ? 60_000 : 30_000;
      if (Date.now() - last >= gap - 1_000) {
        last = Date.now();
        void load();
      }
    }, 30_000);
    const onVisible = () => {
      if (!document.hidden) {
        last = Date.now();
        void load();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(i);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  function updatePrefs(p: AlertPrefs) {
    setPrefs(p);
    setAlertPrefs(p);
  }
  async function togglePopups() {
    if (permission === "default") {
      const p = await requestDesktopPermission();
      setPermission(p);
      if (p === "granted") updatePrefs({ ...prefs, popups: true });
      return;
    }
    updatePrefs({ ...prefs, popups: !prefs.popups });
  }
  function testAlert() {
    if (prefs.sound) playChime();
    if (prefs.popups && desktopPermission() === "granted") {
      try {
        new Notification("Test notification", { body: "This is how a new CRM notification will look.", icon: "/aina-logo.png", tag: "aina-test" });
      } catch {
        /* ignore */
      }
    } else if (prefs.popups) {
      notify.info("This is how a new CRM notification will look.", "Test notification");
    }
  }

  // Refetch on open — without this, doing something in the app and immediately
  // checking the bell showed nothing until the next poll, which reads as
  // notifications not working at all.
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  // Click-outside to close
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (open && ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  async function markAllRead() {
    try {
      const res = await fetch("/api/notifications/mark-read", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      if (!res.ok) return; // leave the badge alone — nothing was actually read
      setItems((arr) => arr.map((n) => ({ ...n, readAt: new Date().toISOString() })));
      setUnread(0);
    } catch {
      /* keep the current state; the next poll reconciles */
    }
  }

  // Opening a notification dismisses it from the panel + marks it read on the
  // server.
  function openOne(n: Notification) {
    setItems((arr) => arr.filter((x) => x.id !== n.id));
    const isSynthetic = n.kind === "birthday_today";
    if (!n.readAt && !isSynthetic) setUnread((u) => Math.max(0, u - 1));
    // The birthday reminder is computed per-request, not a stored row — its id
    // ("birthday-today") isn't a uuid, so mark-read rejects the whole call with
    // a 400. Skip the request rather than firing one that can only fail.
    if (!isSynthetic) {
      fetch("/api/notifications/mark-read", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [n.id] }),
      }).catch(() => {});
    }
    setOpen(false);
  }

  // Today / Earlier, by the reader's calendar day. The birthday reminder is
  // computed for today, so it always belongs to Today.
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const isToday = (n: Notification) => n.kind === "birthday_today" || new Date(n.createdAt) >= startOfToday;
  const sections = [
    { label: "Today", rows: items.filter(isToday) },
    { label: "Earlier", rows: items.filter((n) => !isToday(n)) },
  ].filter((s) => s.rows.length > 0);

  return (
    <div className="relative" ref={ref}>
      <DesktopAlertsPrompt onChange={setPermission} />
      <TaskAssignedCards
        cards={taskCards}
        onOpen={(c) => {
          setTaskCards((cs) => cs.filter((x) => x.id !== c.id));
          markRead(c.id);
          setUnread((u) => Math.max(0, u - 1));
          setItems((xs) => xs.map((x) => (x.id === c.id ? { ...x, readAt: new Date().toISOString() } : x)));
          router.push(c.href);
        }}
        onLater={(c) => setTaskCards((cs) => cs.filter((x) => x.id !== c.id))}
      />
      <Tooltip label="Notifications" hidden={open} align="end">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="relative rounded-md p-1.5 hover:bg-accent"
          aria-label="Notifications"
          aria-haspopup="dialog"
          aria-expanded={open}
        >
          <Bell className="size-4" />
          {unread > 0 && (
            <span className="absolute -top-1 -right-1.5 h-4 min-w-4 px-1 grid place-items-center rounded-full bg-rose-600 text-white text-2xs font-semibold leading-none tabular-nums">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      </Tooltip>

      {open && (
        <div className="absolute right-0 top-full mt-2 border bg-card rounded-md shadow-lg w-80 max-h-[70vh] z-[60] flex flex-col overflow-hidden">
          <div className="border-b px-3 py-2 flex items-center justify-between flex-shrink-0 bg-card">
            <div className="font-medium text-sm">Notifications</div>
            {/* Always offered, so it is where people look for it; inert when
                there is nothing to clear. */}
            <button
              type="button"
              onClick={markAllRead}
              disabled={unread === 0}
              className="text-xs text-primary hover:underline disabled:text-muted-foreground disabled:no-underline disabled:cursor-default"
            >
              Mark all read
            </button>
          </div>
          <div className="border-b px-3 py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs flex-shrink-0 bg-card">
            {permission === "unsupported" ? (
              <span className="text-muted-foreground">This browser cannot show pop-ups</span>
            ) : permission === "denied" ? (
              <span className="text-muted-foreground" title="Click the lock icon left of the address bar, set Notifications to Allow, then reload.">
                <BellOff className="inline size-3.5 -mt-0.5 mr-1" />
                Pop-ups blocked in Chrome
              </span>
            ) : (
              <button
                type="button"
                onClick={togglePopups}
                className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                aria-pressed={permission === "granted" && prefs.popups}
              >
                {permission === "granted" && prefs.popups ? <BellRing className="size-3.5 text-primary" /> : <BellOff className="size-3.5" />}
                {permission === "default" ? "Turn on pop-ups" : prefs.popups ? "Pop-ups on" : "Pop-ups off"}
              </button>
            )}
            <button
              type="button"
              onClick={() => updatePrefs({ ...prefs, sound: !prefs.sound })}
              className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
              aria-pressed={prefs.sound}
            >
              {prefs.sound ? <Volume2 className="size-3.5 text-primary" /> : <VolumeX className="size-3.5" />}
              {prefs.sound ? "Sound on" : "Sound off"}
            </button>
            <button type="button" onClick={testAlert} className="ml-auto text-primary hover:underline">
              Test
            </button>
          </div>
          <div className="flex-1 overflow-y-auto scrollbar-none">
          {items.length === 0 ? (
            <div className="p-6 text-center text-sm text-muted-foreground">No notifications yet.</div>
          ) : (
            sections.map((section) => (
            <div key={section.label}>
            <div className="sticky top-0 z-10 border-b bg-secondary/80 px-3 py-1 text-2xs font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur-sm">
              {section.label}
            </div>
            <ul className="divide-y">
              {section.rows.map((n) => {
                // Today's-birthday reminder is a live, pinned nudge — distinct
                // look (cake + violet wash), a "Today" label, and no unread dot.
                const isBday = n.kind === "birthday_today";
                const Sev = SEVERITY[n.severity] ?? SEVERITY.info;
                const Icon = isBday ? Cake : Sev.icon;
                const Inner = (
                  <div className={`flex items-start gap-2 px-3 py-2 hover:bg-accent ${isBday ? "bg-violet-50/60" : ""} ${!isBday && n.readAt ? "opacity-60" : ""}`}>
                    <Icon className={`size-4 mt-0.5 flex-shrink-0 ${isBday ? "text-violet-600" : Sev.color}`} />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium leading-tight">{n.title}</div>
                      {n.body && <div className="text-xs text-muted-foreground line-clamp-2 mt-0.5">{n.body}</div>}
                      <div className="text-2xs text-muted-foreground mt-1">
                        {isBday
                          ? "Today · tap to wish them"
                          : section.label === "Today"
                          ? new Date(n.createdAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })
                          : new Date(n.createdAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}
                      </div>
                    </div>
                    {!isBday && !n.readAt && <span className="size-1.5 rounded-full bg-primary mt-1.5" />}
                  </div>
                );
                return (
                  <li key={n.id}>
                    {n.linkUrl ? (
                      <Link href={n.linkUrl} onClick={() => openOne(n)}>{Inner}</Link>
                    ) : (
                      Inner
                    )}
                  </li>
                );
              })}
            </ul>
            </div>
            ))
          )}
          </div>
          <div className="border-t border-border px-3 py-2 text-center flex-shrink-0 bg-card">
            <Link
              href="/dashboard/notifications"
              onClick={() => setOpen(false)}
              className="text-xs font-medium text-brand-cyan-deep hover:underline"
            >
              View all notifications →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
