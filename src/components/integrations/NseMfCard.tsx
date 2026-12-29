"use client";

/**
 * Settings → Integrations: the firm's own NSE MF Invest (NMF II) connection.
 * Every firm connects its own API user — the keys never leave the server and
 * are write-only here. Once connected, it fetches clients' KYC status from the
 * KRA (lib/kyc/), and with "Orders" on, the team places orders, XSIPs and
 * mandates on NSE from the client page (lib/nse/).
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { BadgeCheck, Check, Copy, Link2, PlugZap, RefreshCw, Unplug } from "lucide-react";
import { Card, CardHeader, CardBody } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Badge } from "@/components/ui/Badge";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { buttonClass } from "@/components/ui/button-class";
import { MENU_ICON } from "@/components/ui/menu-item-class";
import { ActionMenu, copyText } from "@/components/nse/nse-ui";
import { formatRelative } from "@/lib/utils";
import { NseHealthPanel, type HealthSummary } from "./NseHealthPanel";
import { NseAutomationsPanel } from "./NseAutomationsPanel";

const NSE_SUPPORT = "support@nseinvest.com";

type DP = "P" | "C" | "N";

type State = {
  connected: boolean;
  isActive: boolean;
  env: "live" | "uat" | null;
  memberCode: string | null;
  loginUserId: string | null;
  autoRefresh: boolean;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastError: string | null;
  lastErrorAt: string | null;
  lastRunAt: string | null;
  lastRunChecked: number | null;
  lastRunChanged: number | null;
  transactions: boolean;
  defaultEuin: string | null;
  subBrokerArn: string | null;
  subBrokerCode: string | null;
  dematPhysical: DP;
  lastSchemeSyncAt: string | null;
  lastSchemeCount: number | null;
  lastSchemeError: string | null;
  lastOrderSyncAt: string | null;
  lastHealth: HealthSummary | null;
  uccScanDoneAt: string | null;
  egressIp: string;
};

const DP_LABEL: Record<DP, string> = { P: "Physical (folio)", C: "Demat — CDSL", N: "Demat — NSDL" };

const EMPTY = {
  loginUserId: "",
  memberCode: "",
  apiSecret: "",
  licenseKey: "",
  env: "live" as "live" | "uat",
  autoRefresh: true,
  transactions: false,
  defaultEuin: "",
  subBrokerArn: "",
  subBrokerCode: "",
  dematPhysical: "P" as DP,
};

function KV({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={mono ? "font-mono" : undefined}>{children}</div>
    </div>
  );
}

export function NseMfCard() {
  const toast = useToast();
  const router = useRouter();
  const [state, setState] = useState<State | null>(null);
  const [denied, setDenied] = useState(false);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [form, setForm] = useState(EMPTY);

  async function load() {
    setFailed(false);
    const res = await fetch("/api/integrations/nse-mf", { cache: "no-store" }).catch(() => null);
    if (res?.status === 403) {
      setDenied(true);
      return;
    }
    const j = res?.ok ? ((await res.json().catch(() => null)) as State | null) : null;
    if (!j) {
      setFailed(true);
      return;
    }
    setState(j);
    setForm({
      loginUserId: j.loginUserId ?? "",
      memberCode: j.memberCode ?? "",
      apiSecret: "",
      licenseKey: "",
      env: j.env ?? "live",
      autoRefresh: j.autoRefresh,
      transactions: j.transactions,
      defaultEuin: j.defaultEuin ?? "",
      subBrokerArn: j.subBrokerArn ?? "",
      subBrokerCode: j.subBrokerCode ?? "",
      dematPhysical: j.dematPhysical ?? "P",
    });
    if (!j.connected) setEditing(true);
  }

  useEffect(() => {
    void load();
  }, []);

  if (denied) return null;
  if (!state)
    return (
      <Card>
        <CardHeader title="NSE MF Invest (NMF II)" icon={<BadgeCheck className="size-4" />} />
        <CardBody>
          {failed ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-destructive">NSE settings did not load.</span>
              <Button size="sm" onClick={() => void load()}>
                Try again
              </Button>
            </div>
          ) : (
            <div className="h-16 animate-pulse rounded-md bg-secondary/60" aria-label="Loading" />
          )}
        </CardBody>
      </Card>
    );

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/integrations/nse-mf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          defaultEuin: form.defaultEuin.trim() || null,
          subBrokerArn: form.subBrokerArn.trim() || null,
          subBrokerCode: form.subBrokerCode.trim() || null,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error ?? "Could not save");
        return;
      }
      toast.success("NSE details saved");
      setEditing(false);
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function test() {
    setTesting(true);
    try {
      const res = await fetch("/api/integrations/nse-mf/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const j = await res.json().catch(() => ({}));
      if (j.ok) {
        const k = j.kyc as { ok: boolean; remark?: string; kra?: string; error?: string } | null;
        if (!k) toast.success("Connected. NSE accepted the login.");
        else if (k.ok) toast.success(`Connected. NSE's KYC report answered${k.remark ? `: ${k.remark}` : ""}${k.kra ? ` (${k.kra})` : ""}`);
        else toast.info(`Connected. NSE's KYC report did not answer: ${k.error}`);
      } else toast.error(j.hint ? `${j.error} — ${j.hint}` : j.error ?? "Test failed");
      await load();
    } finally {
      setTesting(false);
    }
  }

  async function refreshSchemes() {
    setSyncing(true);
    try {
      const res = await fetch("/api/integrations/nse-mf/schemes", { method: "POST" });
      const j = await res.json().catch(() => ({}));
      if (res.ok) toast.success(`${(j.count ?? 0).toLocaleString("en-IN")} schemes loaded from NSE`);
      else toast.error(j.error ?? "Could not load NSE's scheme list");
      await load();
    } finally {
      setSyncing(false);
    }
  }

  async function disconnect() {
    const ok = await confirmDialog({
      title: "Disconnect NSE MF Invest?",
      message: "KYC statuses stop updating and no one can place orders on NSE from the CRM. Orders already placed stay on NSE and in the client's history.",
      confirmLabel: "Disconnect",
      tone: "danger",
    });
    if (!ok) return;
    await fetch("/api/integrations/nse-mf", { method: "DELETE" });
    toast.success("Disconnected");
    await load();
  }

  const status = state.connected ? (
    state.lastTestOk === false ? (
      <Badge tone="warning">Needs attention</Badge>
    ) : state.lastTestOk ? (
      <Badge tone="success">Connected</Badge>
    ) : (
      <Badge tone="info">Not tested yet</Badge>
    )
  ) : (
    <Badge tone="neutral">Not connected</Badge>
  );

  const who = [form.memberCode ? `Member code: ${form.memberCode}` : "Member code: ", form.loginUserId ? `Login user ID: ${form.loginUserId}` : "Login user ID: "].join("\n");
  const request = `Please enable API access for our NSE MF Invest user and send the API Secret and the API Member License Key.\n\n${who}\nEnvironment: ${form.env === "uat" ? "UAT (test)" : "Live"}\nServer IP, if you restrict by IP: ${state.egressIp}\nAccess needed: client registration, orders, SIP, mandates, uploads and reports.\n\nThank you.`;
  const copy = async (text: string, said: string) => ((await copyText(text)) ? toast.success(said) : toast.error("Could not copy. Select the text and copy it."));

  const schemesIn = (state.lastSchemeCount ?? 0) > 0;
  const steps: Array<{ label: string; done: boolean; body: ReactNode }> = [
    {
      label: "Get the API keys from NSE",
      done: state.connected,
      body: (
        <div className="space-y-2">
          <p className="text-muted-foreground">
            Email <span className="text-foreground">{NSE_SUPPORT}</span> from the firm&apos;s registered email. NSE replies with an API Secret and a License Key. Helpline: 1800 210 0940.
          </p>
          <pre className="whitespace-pre-wrap rounded-md bg-secondary/70 px-3 py-2 font-sans">{request}</pre>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={<Copy className="size-4" aria-hidden />} onClick={() => void copy(request, "Request copied")}>
              Copy the request
            </Button>
            <a className={buttonClass("ghost", "sm")} href={`mailto:${NSE_SUPPORT}?subject=${encodeURIComponent("API access for NSE MF Invest")}&body=${encodeURIComponent(request)}`}>
              Open in email
            </a>
          </div>
        </div>
      ),
    },
    { label: "Enter the keys", done: state.connected, body: null },
    {
      label: "Test the connection",
      done: state.lastTestOk === true,
      body: (
        <Button size="sm" variant="primary" loading={testing} onClick={test}>
          Test connection
        </Button>
      ),
    },
    {
      label: "Switch on orders",
      done: state.transactions,
      body: (
        <Button size="sm" variant="primary" onClick={() => setEditing(true)}>
          Open the settings
        </Button>
      ),
    },
    {
      label: "Load NSE's scheme list",
      done: schemesIn,
      body: (
        <Button size="sm" variant="primary" loading={syncing} onClick={refreshSchemes}>
          Load schemes
        </Button>
      ),
    },
    {
      label: "Link the clients already on NSE",
      done: !!state.uccScanDoneAt,
      body: (
        <Link href="/dashboard/nse-orders/link-clients" className={buttonClass("primary", "sm")}>
          Link client codes
        </Link>
      ),
    },
  ];
  const at = steps.findIndex((x) => !x.done);

  return (
    <Card>
      <CardHeader title="NSE MF Invest (NMF II)" icon={<BadgeCheck className="size-4" />} action={status} />
      <CardBody>
        <div className="space-y-5 text-sm">
          {at >= 0 && (
            <ol className="nse-setup" aria-label="Setting up NSE">
              {steps.map((x, i) => (
                <li key={x.label} data-done={x.done || undefined} aria-current={i === at ? "step" : undefined}>
                  <span className="nse-num" aria-hidden>
                    {x.done ? <Check className="size-3.5" /> : i + 1}
                  </span>
                  <div className="min-w-0 flex-1 pt-0.5">
                    <div className={i === at ? "font-medium" : x.done ? "text-muted-foreground" : ""}>
                      {x.label}
                      {x.done && <span className="sr-only"> (done)</span>}
                    </div>
                    {i === at && x.body && <div className="mt-2">{x.body}</div>}
                  </div>
                </li>
              ))}
            </ol>
          )}

          {(state.lastError || state.lastSchemeError) && !editing && (
            <div className="space-y-1 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2" role="alert">
              {state.lastError && (
                <p>
                  {state.lastError}
                  {state.lastErrorAt && <span className="text-muted-foreground"> · {formatRelative(state.lastErrorAt)}</span>}
                </p>
              )}
              {state.lastSchemeError && <p>Scheme list: {state.lastSchemeError}</p>}
            </div>
          )}

          {state.connected && !editing && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(
                  [
                    ["Member code", state.memberCode, true],
                    ["Login user", state.loginUserId, true],
                    ["Environment", state.env === "uat" ? "UAT (test)" : "Live", false],
                    ["Orders", state.transactions ? "On" : "Off", false],
                  ] as Array<[string, string | null, boolean]>
                ).map(([label, value, mono]) => (
                  <div key={label} className="min-w-0 rounded-md bg-secondary/70 px-3 py-2">
                    <div className="text-xs text-muted-foreground">{label}</div>
                    <div className={`truncate font-medium ${mono ? "font-mono" : ""}`} title={value ?? undefined}>
                      {value ?? "—"}
                    </div>
                  </div>
                ))}
              </div>
              <details>
                <summary className="cursor-pointer text-muted-foreground hover:text-foreground">All settings and last runs</summary>
                <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-3">
                  <KV label="Last test">{state.lastTestAt ? `${state.lastTestOk ? "Passed" : "Failed"} · ${formatRelative(state.lastTestAt)}` : "Not tested"}</KV>
                  <KV label="Daily KYC refresh">{state.autoRefresh ? "On" : "Off"}</KV>
                  <KV label="Last KYC run">{state.lastRunAt ? `${state.lastRunChecked ?? 0} checked, ${state.lastRunChanged ?? 0} updated · ${formatRelative(state.lastRunAt)}` : "Not run yet"}</KV>
                  <KV label="Units held">{DP_LABEL[state.dematPhysical]}</KV>
                  <KV label="Default EUIN" mono>{state.defaultEuin ?? "Client's RM"}</KV>
                  {(state.subBrokerArn || state.subBrokerCode) && <KV label="Sub-broker" mono>{[state.subBrokerArn, state.subBrokerCode].filter(Boolean).join(" · ")}</KV>}
                  {state.transactions && (
                    <>
                      <KV label="Scheme list">{schemesIn && state.lastSchemeSyncAt ? `${state.lastSchemeCount!.toLocaleString("en-IN")} schemes · ${formatRelative(state.lastSchemeSyncAt)}` : "Not loaded yet"}</KV>
                      <KV label="Order status check">{state.lastOrderSyncAt ? formatRelative(state.lastOrderSyncAt) : "Every 30 min, 8:30 am–9:30 pm"}</KV>
                    </>
                  )}
                  <KV label="Server IP" mono>{state.egressIp}</KV>
                </div>
              </details>
            </>
          )}

          {state.connected && !editing && <NseHealthPanel env={state.env} last={state.lastHealth} onDone={load} />}
          {state.connected && state.transactions && !editing && <NseAutomationsPanel />}

          {editing && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Login User ID" required hint="Exactly as on NSE, capitals included">
                  {(id, d) => <input id={id} aria-describedby={d} className="input-base w-full" value={form.loginUserId} onChange={(e) => set("loginUserId", e.target.value)} autoComplete="off" />}
                </Field>
                <Field label="Member code" required>
                  {(id, d) => <input id={id} aria-describedby={d} className="input-base w-full" value={form.memberCode} onChange={(e) => set("memberCode", e.target.value)} autoComplete="off" />}
                </Field>
                <Field label="API Secret" required={!state.connected} hint={state.connected ? "Leave blank to keep the saved one" : undefined}>
                  {(id, d) => <PasswordInput id={id} aria-describedby={d} className="input-base w-full" value={form.apiSecret} onChange={(e) => set("apiSecret", e.target.value)} autoComplete="new-password" />}
                </Field>
                <Field label="API Member License Key" required={!state.connected} hint={state.connected ? "Leave blank to keep the saved one" : undefined}>
                  {(id, d) => <PasswordInput id={id} aria-describedby={d} className="input-base w-full" value={form.licenseKey} onChange={(e) => set("licenseKey", e.target.value)} autoComplete="new-password" />}
                </Field>
                <Field label="Environment">
                  {(id) => (
                    <select id={id} className="input-base w-full" value={form.env} onChange={(e) => set("env", e.target.value as "live" | "uat")}>
                      <option value="live">Live</option>
                      <option value="uat">UAT (test)</option>
                    </select>
                  )}
                </Field>
                <label className="flex items-center gap-2 self-end pb-2">
                  <input type="checkbox" checked={form.autoRefresh} onChange={(e) => set("autoRefresh", e.target.checked)} />
                  Refresh every client&apos;s KYC status daily
                </label>
              </div>

              <div className="border-t pt-4">
                <label className="flex items-center gap-2 font-medium">
                  <input type="checkbox" checked={form.transactions} onChange={(e) => set("transactions", e.target.checked)} />
                  Place orders on NSE from client pages
                </label>
                {form.transactions && (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Units held" hint="How the firm's clients hold units">
                      {(id, d) => (
                        <select id={id} aria-describedby={d} className="input-base w-full" value={form.dematPhysical} onChange={(e) => set("dematPhysical", e.target.value as DP)}>
                          {(Object.keys(DP_LABEL) as DP[]).map((k) => (
                            <option key={k} value={k}>
                              {DP_LABEL[k]}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                    <Field label="Default EUIN" hint="Used when the client's RM has no EUIN on their profile">
                      {(id, d) => <input id={id} aria-describedby={d} className="input-base w-full font-mono" placeholder="E123456" value={form.defaultEuin} onChange={(e) => set("defaultEuin", e.target.value.toUpperCase())} autoComplete="off" />}
                    </Field>
                    <Field label="Sub-broker ARN" hint="Only if orders go under a sub-broker">
                      {(id, d) => <input id={id} aria-describedby={d} className="input-base w-full font-mono" placeholder="ARN-12345" value={form.subBrokerArn} onChange={(e) => set("subBrokerArn", e.target.value.toUpperCase())} autoComplete="off" />}
                    </Field>
                    <Field label="Sub-broker code">
                      {(id, d) => <input id={id} aria-describedby={d} className="input-base w-full font-mono" value={form.subBrokerCode} onChange={(e) => set("subBrokerCode", e.target.value)} autoComplete="off" />}
                    </Field>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t pt-4">
            {editing ? (
              <>
                <Button variant="primary" loading={saving} onClick={save}>
                  Save
                </Button>
                {state.connected && (
                  <Button variant="ghost" onClick={() => setEditing(false)}>
                    Cancel
                  </Button>
                )}
              </>
            ) : (
              <>
                {state.transactions && (
                  <Link href="/dashboard/nse-orders" className={buttonClass("secondary")}>
                    Open NSE Orders
                  </Link>
                )}
                <Button onClick={() => setEditing(true)}>Edit settings</Button>
                <ActionMenu
                  label="More NSE settings"
                  items={[
                    { label: testing ? "Testing…" : "Test connection", icon: <PlugZap className={MENU_ICON} aria-hidden />, onClick: () => void test() },
                    ...(state.transactions
                      ? [
                          { label: "Reload the scheme list", icon: <RefreshCw className={MENU_ICON} aria-hidden />, onClick: () => void refreshSchemes() },
                          { label: "Link client codes", icon: <Link2 className={MENU_ICON} aria-hidden />, onClick: () => router.push("/dashboard/nse-orders/link-clients") },
                        ]
                      : []),
                    { label: "Disconnect NSE", icon: <Unplug className="size-4 shrink-0" aria-hidden />, onClick: () => void disconnect(), danger: true },
                  ]}
                />
              </>
            )}
          </div>
        </div>
      </CardBody>
    </Card>
  );
}
