"use client";

/**
 * Tells the person when their login has ended, instead of a form's bare
 * "not authenticated" (2026-12-18). It watches the dashboard's own API calls
 * (lib/auth/session-ended.ts says which answers count) and opens a popup:
 * "Session ended — please sign in again".
 *
 * Sign in opens in a NEW tab on purpose: the page behind keeps what was typed,
 * and the login cookie is shared, so the same button works once they are back.
 * One popup at a time; it can come back if they try again before signing in.
 */

import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { SESSION_ENDED_MESSAGE, SESSION_ENDED_TITLE, isSessionEndedResponse, sameSitePath } from "@/lib/auth/session-ended";

export function SessionEndedGuard() {
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  openRef.current = open;

  useEffect(() => {
    const original = window.fetch;
    const guarded: typeof window.fetch = async (input, init) => {
      const res = await original.call(window, input, init);
      if (res.status === 401 && !openRef.current) {
        const path = sameSitePath(input, window.location.origin);
        if (path) {
          void res.clone().json().then(
            (body: { error?: unknown } | null) => {
              if (isSessionEndedResponse({ path, status: res.status, error: body?.error })) setOpen(true);
            },
            () => undefined,
          );
        }
      }
      return res;
    };
    window.fetch = guarded;
    return () => {
      if (window.fetch === guarded) window.fetch = original;
    };
  }, []);

  return (
    <ConfirmDialog
      open={open}
      title={SESSION_ENDED_TITLE}
      message={SESSION_ENDED_MESSAGE}
      confirmLabel="Sign in again"
      cancelLabel="Close"
      onConfirm={() => {
        window.open("/login", "_blank");
        setOpen(false);
      }}
      onCancel={() => setOpen(false)}
    />
  );
}
