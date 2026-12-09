"use client";

/**
 * The one-time "turn on notifications" card (2026-11-20). Chrome only shows
 * its full "Allow notifications" prompt when a site asks from a click, so the
 * CRM asks here first; "Turn on" opens Chrome's prompt. "Not now" asks again
 * in a week. Hidden when the browser cannot notify, once permission is given
 * or refused (refused → the bell panel explains how to unblock), and when
 * pop-ups are switched off on this device.
 */

import { useEffect, useState } from "react";
import { BellRing, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  desktopPermission,
  getAlertPrefs,
  playChime,
  promptSnoozed,
  requestDesktopPermission,
  snoozePrompt,
  type PermissionState,
} from "@/lib/notifications/desktop-alerts";

export function DesktopAlertsPrompt({ onChange }: { onChange?: (p: PermissionState) => void }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    // Read browser state after mount (never during render: SSR has no window).
    setShow(desktopPermission() === "default" && !promptSnoozed() && getAlertPrefs().popups);
  }, []);

  if (!show) return null;

  async function turnOn() {
    const p = await requestDesktopPermission();
    setShow(false);
    onChange?.(p);
    if (p === "granted") {
      playChime();
      try {
        new Notification("Notifications are on", { body: "New CRM notifications will pop up here with a sound.", icon: "/aina-logo.png", tag: "aina-welcome" });
      } catch {
        /* ignore */
      }
    }
  }

  return (
    <div role="dialog" aria-label="Turn on notifications" className="fixed bottom-4 right-4 z-50 w-80 card-surface p-4 shadow-lg print:hidden">
      <button
        type="button"
        onClick={() => {
          snoozePrompt();
          setShow(false);
        }}
        className="btn-icon absolute right-2 top-2"
        aria-label="Not now"
      >
        <X className="size-4" />
      </button>
      <div className="flex gap-3 pr-6">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
          <BellRing className="size-4" />
        </span>
        <div className="space-y-1">
          <div className="text-sm font-semibold">Turn on notifications</div>
          <p className="text-xs text-muted-foreground">Get a pop-up and a sound for every new CRM notification, even when this tab is in the background.</p>
        </div>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            snoozePrompt();
            setShow(false);
          }}
        >
          Not now
        </Button>
        <Button size="sm" variant="primary" onClick={turnOn}>
          Turn on
        </Button>
      </div>
    </div>
  );
}
