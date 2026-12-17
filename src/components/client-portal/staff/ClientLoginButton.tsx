"use client";

/**
 * Client page → More actions → "Client login": is it on for this client,
 * have they signed in, and an invite by email or the RM's own WhatsApp.
 */
import { useEffect, useState } from "react";
import { Copy, Mail, MessageCircle, UserRound } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/Dialog";
import { buttonClass } from "@/components/ui/button-class";
import { formatDate } from "@/lib/format";

type Status = {
  firmEnabled: boolean; disabled: boolean; invitedAt: string | null; firstLoginAt: string | null;
  lastLoginAt: string | null; loginCount: number; hasMobile: boolean; hasEmail: boolean;
};

export function ClientLoginButton({ investorId, canEdit, triggerClassName }: { investorId: string; canEdit: boolean; triggerClassName?: string }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ status: Status; link: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const r = await fetch(`/api/investors/${investorId}/client-login`, { cache: "no-store" });
    if (r.ok) setData(await r.json());
  }
  useEffect(() => { if (open) void load(); }, [open]);

  async function invite(channel: "email" | "whatsapp" | "copy") {
    setBusy(true);
    const r = await fetch(`/api/investors/${investorId}/client-login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ channel }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { toast.error("Could not invite", j.error ?? "Please try again."); return; }
    if (channel === "whatsapp" && j.waMeUrl) window.open(j.waMeUrl, "_blank", "noopener");
    if (channel === "copy") { await navigator.clipboard.writeText(j.text); toast.success("Invite copied"); }
    if (channel === "email") toast.success("Invite emailed");
    await load();
  }

  async function setDisabled(disabled: boolean) {
    setBusy(true);
    const r = await fetch(`/api/investors/${investorId}/client-login`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ disabled }) });
    setBusy(false);
    if (!r.ok) { toast.error("Could not save", "Please try again."); return; }
    toast.success(disabled ? "Client login switched off for this client" : "Client login switched on for this client");
    await load();
  }

  const s = data?.status;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className={triggerClassName ?? buttonClass("secondary", "sm")}>
        <UserRound className="size-4 shrink-0 text-muted-foreground" /> Client login
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Client login</DialogTitle>
          <DialogDescription>
            {!s ? "Loading…"
              : !s.firmEnabled ? "Switched off for the firm. An administrator can switch it on in Settings → Client login."
              : s.disabled ? "Switched off for this client."
              : s.lastLoginAt ? `Last signed in ${formatDate(s.lastLoginAt)} · ${s.loginCount} sign-in${s.loginCount === 1 ? "" : "s"}.`
              : s.invitedAt ? `Invited ${formatDate(s.invitedAt)}. Not signed in yet.`
              : "Not invited yet."}
          </DialogDescription>
        </DialogHeader>
        {s && s.firmEnabled && !s.disabled && (
          <div className="mt-4 space-y-2">
            {!s.hasMobile && !s.hasEmail && <p className="text-sm text-warning">Add a mobile or email to this client first — the sign-in code goes there.</p>}
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className={buttonClass("primary", "sm")} disabled={busy || !s.hasMobile} onClick={() => invite("whatsapp")}><MessageCircle className="size-3.5" /> WhatsApp</button>
                <button type="button" className={buttonClass("secondary", "sm")} disabled={busy || !s.hasEmail} onClick={() => invite("email")}><Mail className="size-3.5" /> Email</button>
                <button type="button" className={buttonClass("ghost", "sm")} disabled={busy} onClick={() => invite("copy")}><Copy className="size-3.5" /> Copy</button>
              </div>
            )}
          </div>
        )}
        {s && s.firmEnabled && canEdit && (
          <div className="mt-4 border-t pt-3">
            <button type="button" className={buttonClass("ghost", "sm")} disabled={busy} onClick={() => setDisabled(!s.disabled)}>
              {s.disabled ? "Switch on for this client" : "Switch off for this client"}
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
