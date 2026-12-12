"use client";

/**
 * The firm's general risk-profile link — copy it, send it to any client, and
 * (for whoever may manage risk profiles) switch it off or replace it.
 * Page: /dashboard/risk-profiles/general-link. API: PATCH /api/risk-profiles/general-link.
 */

import { useState } from "react";
import { Copy, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { buttonClass } from "@/components/ui/button-class";
import { Card, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { notify } from "@/components/ui/Toast";

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    notify.success(`${what} copied.`);
  } catch {
    notify.error("Couldn't copy — select the text and copy it yourself.");
  }
}

export function GeneralLinkPanel({
  origin,
  token: initialToken,
  enabled: initialEnabled,
  canManage,
}: {
  origin: string;
  token: string;
  enabled: boolean;
  canManage: boolean;
}) {
  const [token, setToken] = useState(initialToken);
  const [enabled, setEnabled] = useState(initialEnabled);
  const [busy, setBusy] = useState<"toggle" | "replace" | null>(null);

  const url = `${origin}/rp/${token}`;
  const message = `Please complete or update your risk profile here: ${url}`;

  async function act(action: "enable" | "disable" | "replace") {
    setBusy(action === "replace" ? "replace" : "toggle");
    try {
      const res = await fetch("/api/risk-profiles/general-link", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(j.error ?? "That didn't work. Please try again.");
        return;
      }
      setToken(j.token);
      setEnabled(j.enabled);
      notify.success(
        action === "replace"
          ? "New link ready. Share it again — the old one no longer works."
          : action === "enable"
            ? "The link is working again."
            : "The link has been switched off.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function replace() {
    const ok = await confirmDialog({
      title: "Replace the link?",
      message: "The current link stops working at once, wherever you have shared it. You will need to send the new link.",
      confirmLabel: "Replace link",
      tone: "danger",
    });
    if (ok) await act("replace");
  }

  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-5">
        <CardHeader
          title="Your general risk-profile link"
          action={<Badge tone={enabled ? "success" : "neutral"}>{enabled ? "Working" : "Switched off"}</Badge>}
        />
        <div className="flex flex-wrap items-center gap-2">
          <input
            readOnly
            value={url}
            aria-label="General risk-profile link"
            onFocus={(e) => e.currentTarget.select()}
            className="input-base min-w-0 flex-1 font-mono text-xs"
          />
          <Button variant="primary" icon={<Copy className="size-4" aria-hidden />} onClick={() => copy(url, "Link")}>
            Copy link
          </Button>
          <a href={url} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary")}>
            <ExternalLink className="size-4" aria-hidden /> Open
          </a>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" icon={<Copy className="size-3.5" aria-hidden />} onClick={() => copy(message, "Message")}>
            Copy as a message
          </Button>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(message)}`}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClass("ghost")}
          >
            Share on WhatsApp
          </a>
        </div>
      </Card>

      {canManage && (
        <Card className="space-y-3 p-5">
          <CardHeader title="Manage the link" />
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" loading={busy === "toggle"} disabled={busy !== null} onClick={() => act(enabled ? "disable" : "enable")}>
              {enabled ? "Switch the link off" : "Switch the link on"}
            </Button>
            <Button variant="ghost" loading={busy === "replace"} disabled={busy !== null} onClick={replace}>
              Replace the link
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Switched off, the link tells visitors to contact you. Replace it only if it is being misused: the old link
            stops working at once.
          </p>
        </Card>
      )}
    </div>
  );
}
