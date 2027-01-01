"use client";

/** Settings → Integrations → Microsoft Teams: links on online meetings (firm flag `teamsMeetings`). */
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Copy, Video } from "lucide-react";
import { NavButton } from "@/components/common/SecureLinkButtons";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { Field } from "@/components/ui/Field";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { useToast } from "@/components/ui/Toast";

type Status = {
  enabled: boolean; connected: boolean; hasCredentials?: boolean; needsReconnect?: boolean;
  account?: string | null; directoryId?: string | null; clientId?: string | null;
};

const CONNECT = "/api/integrations/teams/connect";

export function TeamsCard() {
  const toast = useToast();
  const params = useSearchParams();
  const [st, setSt] = useState<Status | null>(null);
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ directoryId: "", clientId: "", clientSecret: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  // One Microsoft app serves Teams links and the firm's mailbox (Settings → Email).
  const redirects = [
    { label: "Teams links", url: `${origin}/api/integrations/teams/callback` },
    { label: "Mailbox", url: `${origin}/api/settings/integrations/mailbox/oauth/microsoft/callback` },
  ];

  const load = useCallback(async () => {
    const r = await fetch("/api/integrations/teams").catch(() => null);
    if (!r?.ok) return;
    const s = (await r.json()) as Status;
    setSt(s);
    setF({ directoryId: s.directoryId ?? "", clientId: s.clientId ?? "", clientSecret: "" });
  }, []);
  useEffect(() => { void load(); }, [load]);

  const result = params.get("teams");
  useEffect(() => {
    if (result === "connected") toast.success("Online meetings now get a Teams link.", "Teams connected");
    else if (result === "error") toast.error("Microsoft did not complete the sign-in. Check the three values and the redirect URL.", "Teams not connected");
    else if (result === "denied") toast.error("Only the firm owner can connect Teams.");
    else if (result === "nocreds") toast.warning("Save the app details first.");
  }, [result, toast]);

  async function send(action: string, body: Record<string, unknown> = {}): Promise<boolean> {
    setBusy(action);
    try {
      const r = await fetch("/api/integrations/teams", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, ...body }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) toast.error(j.error ?? "That did not work.", "Teams");
      return r.ok;
    } catch {
      toast.error("No answer from the server. Try again.", "Teams");
      return false;
    } finally {
      setBusy(null);
    }
  }

  // Only the owner gets `hasCredentials`; for everyone else there is nothing to set.
  if (!st?.enabled || st.hasCredentials === undefined) return null;
  const form = edit || !st.hasCredentials;

  return (
    <div className="card-surface p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Video className="size-5" /> Microsoft Teams</h3>
        <Badge raw tone={st.connected ? "success" : st.needsReconnect ? "danger" : "neutral"}>
          {st.connected ? "Connected" : st.needsReconnect ? "Sign in again" : st.hasCredentials ? "Not signed in" : "Not connected"}
        </Badge>
      </div>

      {st.account && <p className="text-xs text-muted-foreground">Meetings are made by {st.account}</p>}

      {!form && (
        <div className="flex flex-wrap gap-2">
          {st.connected ? (
            <Button size="sm" loading={busy === "test"} onClick={async () => { if (await send("test")) toast.success("A test meeting was made and removed.", "Teams works"); else void load(); }}>
              Test
            </Button>
          ) : (
            <NavButton url={CONNECT} className="btn-primary text-xs">Sign in with Microsoft</NavButton>
          )}
          {st.connected && <NavButton url={CONNECT} className="btn-ghost text-xs">Change account</NavButton>}
          <Button size="sm" variant="ghost" onClick={() => setEdit(true)}>Edit app details</Button>
          {st.connected && (
            <Button size="sm" variant="ghost" loading={busy === "disconnect"} onClick={async () => {
              if (!(await confirmDialog({ title: "Disconnect Teams?", message: "New online meetings get no Teams link. Links already sent keep working.", confirmLabel: "Disconnect", tone: "danger" }))) return;
              if (await send("disconnect")) await load();
            }}>Disconnect</Button>
          )}
        </div>
      )}

      {form && (
        <form className="space-y-3" onSubmit={async (e) => {
          e.preventDefault();
          if (await send("save", f)) { setEdit(false); await load(); toast.success("Now sign in with Microsoft.", "Saved"); }
        }}>
          <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
            <li>In entra.microsoft.com open App registrations → New registration (accounts in this organisation only).</li>
            <li>Authentication → Add a platform → Web: add both addresses below.</li>
            <li>API permissions → Microsoft Graph → Delegated: OnlineMeetings.ReadWrite for Teams links, IMAP.AccessAsUser.All and SMTP.Send for the mailbox. Then Grant admin consent.</li>
            <li>Certificates &amp; secrets → New client secret; copy its Value.</li>
          </ol>
          {redirects.map((r) => (
            <div key={r.url} className="flex items-center gap-2">
              <code className="flex-1 break-all rounded-md bg-secondary px-2.5 py-1.5 text-2xs">{r.url}</code>
              <button type="button" className="btn-icon" aria-label={`Copy the redirect address for ${r.label}`}
                onClick={() => navigator.clipboard?.writeText(r.url).then(() => toast.success("Copied."), () => {})}>
                <Copy className="size-4" />
              </button>
            </div>
          ))}
          <Field label="Directory (tenant) ID" required>
            {(id) => <input id={id} required className="input-base" value={f.directoryId} onChange={(e) => setF({ ...f, directoryId: e.target.value })} />}
          </Field>
          <Field label="Application (client) ID" required>
            {(id) => <input id={id} required className="input-base" value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })} />}
          </Field>
          <Field label="Client secret (Value)" required>
            {(id) => <PasswordInput id={id} required className="input-base" value={f.clientSecret} onChange={(e) => setF({ ...f, clientSecret: e.target.value })} />}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" size="sm" loading={busy === "save"}>Save</Button>
            {st.hasCredentials && <Button size="sm" variant="ghost" onClick={() => setEdit(false)}>Cancel</Button>}
          </div>
        </form>
      )}
    </div>
  );
}
