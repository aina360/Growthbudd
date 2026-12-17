"use client";

import { useId, useEffect, useState } from "react";
import { Check, AlertCircle, Loader2, MessageCircle, RefreshCw } from "lucide-react";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import RequiredWhatsappTemplates from "./RequiredWhatsappTemplates";

type Status = {
  connected: boolean;
  keyHint?: string;
  webhookUrl?: string;
  defaultLanguage?: string;
  /** This firm's webhook link, to add in Vartify → Settings → Webhooks. */
  inboundUrl?: string;
  webhookSecretSet?: boolean;
};

type WsNumber = { display_phone_number?: string; id?: string };
type Verify = {
  connected: boolean;
  ok: boolean;
  workspaceName?: string | null;
  numbers?: WsNumber[];
  error?: string | null;
  httpStatus?: number | null;
};

export default function VartifyConnectCard() {
  const uid = useId();
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [apiKey, setApiKey] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [defaultLanguage, setDefaultLanguage] = useState("en_US");

  // Set when the firm has just connected: the templates panel opens and watches
  // the required templates being created and sent to Meta.
  const [watchSince, setWatchSince] = useState(0);
  const [verify, setVerify] = useState<Verify | null>(null);
  const [verifying, setVerifying] = useState(false);

  async function checkConnection() {
    setVerifying(true);
    try {
      const res = await fetch("/api/settings/integrations/vartify/verify", { cache: "no-store" });
      if (res.ok) setVerify((await res.json()) as Verify);
    } finally {
      setVerifying(false);
    }
  }

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/settings/integrations/vartify");
      if (res.ok) {
        const data = (await res.json()) as Status;
        setStatus(data);
        if (data.webhookUrl) setWebhookUrl(data.webhookUrl);
        if (data.defaultLanguage) setDefaultLanguage(data.defaultLanguage);
        setEditing(!data.connected);
        if (data.connected) void checkConnection();
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function save() {
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/settings/integrations/vartify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey: apiKey.trim(),
          webhookUrl: webhookUrl.trim() || undefined,
          defaultLanguage: defaultLanguage.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ kind: "err", text: data?.error ?? "Could not save the key" });
      } else {
        setStatus(data);
        setApiKey("");
        setEditing(false);
        setMsg({
          kind: "ok",
          text: "Vartify connected. We are creating your required WhatsApp templates and sending them to Meta for approval.",
        });
        setWatchSince(Date.now());
      }
    } catch {
      setMsg({ kind: "err", text: "Network error — please try again" });
    } finally {
      setSaving(false);
    }
  }

  async function disconnect() {
    if (!(await confirmDialog({ title: "Disconnect Vartify?", message: "WhatsApp sends will stop until you add a key again.", confirmLabel: "Disconnect", tone: "danger" }))) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/settings/integrations/vartify", { method: "DELETE" });
      if (res.ok) {
        setStatus({ connected: false });
        setEditing(true);
        setMsg({ kind: "ok", text: "Disconnected." });
      } else {
        const data = await res.json();
        setMsg({ kind: "err", text: data?.error ?? "Could not disconnect" });
      }
    } finally {
      setSaving(false);
    }
  }

  const connected = status?.connected;

  return (
    <div className="border rounded-lg bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold flex items-center gap-2">
            <MessageCircle className="size-4 text-emerald-600" /> Vartify WhatsApp
          </h3>
          
        </div>
        <span
          className={`text-xs px-2 py-1 rounded-full flex items-center gap-1 ${
            connected ? "bg-emerald-50 text-emerald-700" : "bg-secondary text-muted-foreground"
          }`}
        >
          {loading ? (
            <Loader2 className="size-3 animate-spin" />
          ) : connected ? (
            <>
              <Check className="size-3" /> Connected
            </>
          ) : (
            <>
              <AlertCircle className="size-3" /> Not connected
            </>
          )}
        </span>
      </div>

      <div className="mt-4 pt-4 border-t space-y-3">
        {connected && !editing ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="text-sm">
                <span className="text-muted-foreground">Webhook key:</span>{" "}
                <span className="font-mono">{status?.keyHint ?? "••••"}</span>
                <span className="text-muted-foreground ml-3">Language:</span>{" "}
                <span className="font-mono">{status?.defaultLanguage ?? "en_US"}</span>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => setEditing(true)}
                  className="text-sm px-3 py-1.5 rounded-md border hover:bg-accent"
                >
                  Update key
                </button>
                <button
                  onClick={disconnect}
                  disabled={saving}
                  className="text-sm px-3 py-1.5 rounded-md border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50"
                >
                  Disconnect
                </button>
              </div>
            </div>

            {/* Live workspace identity — tells the firm WHICH Vartify workspace this
                key belongs to (= where they must create + approve templates). */}
            <div className="rounded-md bg-muted/40 border border-border px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Connected workspace</span>
                <button
                  onClick={checkConnection}
                  disabled={verifying}
                  className="text-xs inline-flex items-center gap-1 text-brand-cyan-deep hover:underline disabled:opacity-50"
                >
                  {verifying ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />} Check
                </button>
              </div>
              {verifying && !verify ? (
                <div className="text-xs text-muted-foreground mt-1">Checking…</div>
              ) : verify?.ok ? (
                <div className="mt-1">
                  {verify.workspaceName ? (
                    <div className="font-semibold">{verify.workspaceName}</div>
                  ) : verify.numbers && verify.numbers.length > 0 ? (
                    <div className="font-semibold">
                      Workspace with number {verify.numbers.map((n) => n.display_phone_number).filter(Boolean).join(", ")}
                    </div>
                  ) : (
                    <div className="text-amber-700">
                      The key works (Vartify replied{verify.httpStatus ? ` HTTP ${verify.httpStatus}` : ""}), but no
                      workspace name or sender number came back — this usually means the WhatsApp number isn’t set
                      up in this Vartify workspace yet, or this is a <span className="font-medium">webhook</span> key
                      rather than an <span className="font-medium">API</span> key (generate one in Vartify → API
                      Keys). Finish setup in the Vartify console, then re-check.
                    </div>
                  )}
                  {verify.workspaceName && verify.numbers && verify.numbers.length > 0 && (
                    <div className="text-xs text-muted-foreground mt-0.5">
                      Sender{verify.numbers.length > 1 ? "s" : ""}:{" "}
                      {verify.numbers.map((n) => n.display_phone_number).filter(Boolean).join(", ")}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground mt-1.5">
                    Your required WhatsApp templates are created and sent to Meta for approval automatically. Templates you
                    make yourself in Templates can be submitted from there, or authored in the Vartify console and brought
                    in with “Fetch from WhatsApp”.{" "}
                    <a href="https://wapi.ainatech.in" target="_blank" rel="noopener noreferrer" className="text-brand-cyan-deep underline">
                      Open Vartify console ↗
                    </a>
                  </p>
                </div>
              ) : verify ? (
                <div className="text-xs text-rose-600 mt-1">
                  Couldn’t verify: {verify.error ?? "unknown error"}. Your key may be wrong — Update key.
                </div>
              ) : null}
            </div>

            <IncomingMessages status={status} onSaved={setStatus} />

            <RequiredWhatsappTemplates canManage watchSince={watchSince} />
          </div>
        ) : (
          <>
            <div>
              <label className="text-xs font-medium text-muted-foreground">
                Vartify webhook key (api_key) <span className="text-red-500">*</span>
              </label>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="e.g. Aina@001"
                autoComplete="off"
                className="mt-1 w-full rounded-md border px-3 py-2 text-sm font-mono bg-background"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Find this in Vartify → Developer / Webhooks. Stored encrypted; we never show it back.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor={`${uid}-endpoint-url-optional-leave-blank`} className="text-xs font-medium text-muted-foreground">
                  Endpoint URL (optional — leave blank)
                </label>
                <input id={`${uid}-endpoint-url-optional-leave-blank`}
                  type="text"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="Leave blank — defaults to beckend.ainatech.in"
                  className="mt-1 w-full rounded-md border px-3 py-2 text-sm bg-background"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Only set this if AINA gives you a custom host. The API path is added automatically.
                </p>
              </div>
              <div>
                <label htmlFor={`${uid}-default-language`} className="text-xs font-medium text-muted-foreground">
                  Default language
                </label>
                <input id={`${uid}-default-language`}
                  type="text"
                  value={defaultLanguage}
                  onChange={(e) => setDefaultLanguage(e.target.value)}
                  placeholder="en_US"
                  className="mt-1 w-full rounded-md border px-3 py-2 text-sm font-mono bg-background"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={save}
                disabled={saving || apiKey.trim().length === 0}
                className="text-sm px-4 py-2 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-2"
              >
                {saving && <Loader2 className="size-3.5 animate-spin" />}
                {connected ? "Update key" : "Connect Vartify"}
              </button>
              {connected && (
                <button
                  onClick={() => {
                    setEditing(false);
                    setApiKey("");
                  }}
                  className="text-sm px-3 py-2 rounded-md border hover:bg-accent"
                >
                  Cancel
                </button>
              )}
            </div>
          </>
        )}

        {msg && (
          <p className={`text-sm ${msg.kind === "ok" ? "text-emerald-600" : "text-red-600"}`}>
            {msg.text}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Customer replies reach the CRM through a webhook the firm adds in ITS Vartify
 * workspace. The link names this firm; the secret Vartify shows once proves a
 * delivery came from Vartify (api/webhooks/vartify).
 */
function IncomingMessages({ status, onSaved }: { status: Status | null; onSaved: (s: Status) => void }) {
  const uid = useId();
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  if (!status?.inboundUrl) return null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(status!.inboundUrl!);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setNote("Copy failed — select the link and copy it.");
    }
  }

  // One click: the CRM creates the webhook in Vartify and keeps its secret.
  async function connect() {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/settings/integrations/vartify/webhook", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setNote(data?.error ?? "Could not connect incoming messages");
      else {
        onSaved({ ...status!, webhookSecretSet: true });
        const others = (data.others ?? []) as string[];
        setNote(others.length
          ? `Connected. Vartify also sends to ${others.join(", ")} — delete that webhook in Vartify if it is an old link to this CRM.`
          : "Connected.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function saveSecret() {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/settings/integrations/vartify", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ webhookSecret: secret.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setNote(data?.error ?? "Could not save the secret");
      else {
        onSaved(data as Status);
        setSecret("");
        setNote("Saved.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-md bg-muted/40 border border-border px-3 py-2 text-sm space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Incoming messages</span>
        <span className={`text-xs ${status.webhookSecretSet ? "text-emerald-700" : "text-amber-700"}`}>
          {status.webhookSecretSet ? "Secret saved" : "Secret not saved"}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={connect}
          disabled={busy}
          className="text-xs px-2.5 py-1 rounded-md bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          {busy ? "Connecting…" : status.webhookSecretSet ? "Reconnect" : "Connect"}
        </button>
        <span className="text-xs text-muted-foreground">Needs the <span className="font-mono">webhooks:write</span> permission on the token.</span>
      </div>
      <p className="text-xs text-muted-foreground">
        Or by hand: in Vartify → Settings → Webhooks, add this link for <span className="font-mono">message.received</span>, <span className="font-mono">message.sent</span> and <span className="font-mono">message.status</span>, then paste the <span className="font-mono">whsec_</span> secret.
      </p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded border bg-background px-2 py-1 text-xs" title={status.inboundUrl}>{status.inboundUrl}</code>
        <button type="button" onClick={copy} className="text-xs px-2.5 py-1 rounded-md border hover:bg-accent">
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <div className="flex items-center gap-2">
        <label htmlFor={`${uid}-secret`} className="sr-only">Webhook secret</label>
        <input
          id={`${uid}-secret`}
          type="password"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          placeholder={status.webhookSecretSet ? "Replace the saved secret" : "Webhook secret from Vartify"}
          autoComplete="off"
          className="min-w-0 flex-1 rounded-md border px-2 py-1 text-xs font-mono bg-background"
        />
        <button
          type="button"
          onClick={saveSecret}
          disabled={busy || !secret.trim()}
          className="text-xs px-2.5 py-1 rounded-md border hover:bg-accent disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}
