"use client";

/**
 * Settings → Integrations: the firm's own NSE MF Invest (NMF II) connection.
 * Every firm connects its own API user — the keys never leave the server and
 * are write-only here. Once connected, it fetches clients' KYC status from the
 * KRA (lib/kyc/), and with "Orders" on, the team places orders, XSIPs and
 * mandates on NSE from the client page (lib/nse/).
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import { BadgeCheck, Copy, RefreshCw } from "lucide-react";
import { Card, CardHeader, CardBody } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Badge } from "@/components/ui/Badge";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { buttonClass } from "@/components/ui/button-class";
import { formatRelative } from "@/lib/utils";
import { NseHealthPanel, type HealthSummary } from "./NseHealthPanel";
import { NseAutomationsPanel } from "./NseAutomationsPanel";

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
  const [state, setState] = useState<State | null>(null);
  const [denied, setDenied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [form, setForm] = useState(EMPTY);

  async function load() {
    const res = await fetch("/api/integrations/nse-mf", { cache: "no-store" });
    if (res.status === 403) {
      setDenied(true);
      return;
    }
    const j = (await res.json()) as State;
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

  if (denied || !state) return null;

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
        toast.success(k ? (k.ok ? `Connected — KYC check answered: ${k.remark ?? "OK"}${k.kra ? ` (${k.kra})` : ""}` : `Connected. The KYC check failed: ${k.error}`) : "Connected — NSE accepted the login");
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
      <Badge tone="info">Saved — test it</Badge>
    )
  ) : (
    <Badge tone="neutral">Not connected</Badge>
  );

  return (
    <Card>
      <CardHeader title="NSE MF Invest (NMF II)" icon={<BadgeCheck className="size-4" />} action={status} />
      <CardBody>
        <div className="space-y-4 text-sm">
          <details className="rounded-md bg-secondary/70 px-3 py-2" open={!state.connected}>
            <summary className="cursor-pointer font-medium">What to get from NSE first</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>Ask NSE MF Invest to enable <strong>API access</strong> for your Member Desk login user. NSE gives you the <strong>API Secret</strong> and the <strong>API Member License Key</strong>.</li>
              <li>
                Ask NSE to <strong>whitelist this server&apos;s IP</strong> against that user: <span className="font-mono text-foreground">{state.egressIp}</span>{" "}
                <button
                  type="button"
                  className="btn-icon inline-flex align-middle"
                  aria-label="Copy the IP"
                  onClick={() => {
                    void navigator.clipboard?.writeText(state.egressIp);
                    toast.info("Copied");
                  }}
                >
                  <Copy className="size-3.5" aria-hidden />
                </button>
              </li>
              <li>Make sure that user&apos;s Member Desk role allows Client Registration, Order Entry, SIP, Mandate and Reports — NSE checks each API against it.</li>
              <li>Enter the details below, save, and press <strong>Test connection</strong>. Try UAT first if NSE gave you UAT keys.</li>
              <li>Run the <strong>Health check</strong>, switch on <strong>Orders</strong>, load the scheme list, and <strong>link existing client codes</strong>.</li>
            </ol>
          </details>

          {state.connected && !editing && (
            <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-3">
              <KV label="Login User ID" mono>{state.loginUserId}</KV>
              <KV label="Member code" mono>{state.memberCode}</KV>
              <KV label="Environment">{state.env === "uat" ? "UAT (test)" : "Live"}</KV>
              <KV label="Last test">{state.lastTestAt ? `${state.lastTestOk ? "Passed" : "Failed"} · ${formatRelative(state.lastTestAt)}` : "Not tested"}</KV>
              <KV label="KYC daily refresh">{state.autoRefresh ? "On" : "Off"}</KV>
              <KV label="Last KYC run">
                {state.lastRunAt ? `${state.lastRunChecked ?? 0} checked, ${state.lastRunChanged ?? 0} updated · ${formatRelative(state.lastRunAt)}` : "Not run yet"}
              </KV>
              <KV label="Orders on NSE">{state.transactions ? "On" : "Off"}</KV>
              <KV label="Holding mode">{DP_LABEL[state.dematPhysical]}</KV>
              <KV label="Default EUIN" mono>{state.defaultEuin ?? "Client's RM"}</KV>
              {(state.subBrokerArn || state.subBrokerCode) && (
                <KV label="Sub-broker" mono>{[state.subBrokerArn, state.subBrokerCode].filter(Boolean).join(" · ")}</KV>
              )}
              {state.transactions && (
                <>
                  <KV label="Scheme list">
                    {state.lastSchemeCount != null && state.lastSchemeSyncAt
                      ? `${state.lastSchemeCount.toLocaleString("en-IN")} schemes · ${formatRelative(state.lastSchemeSyncAt)}`
                      : "Not loaded yet"}
                  </KV>
                  <KV label="Order status check">{state.lastOrderSyncAt ? formatRelative(state.lastOrderSyncAt) : "Every 30 min, 8:30 am–9:30 pm"}</KV>
                </>
              )}
              {state.lastSchemeError && <div className="text-destructive sm:col-span-3">Scheme list: {state.lastSchemeError}</div>}
              {state.lastError && (
                <div className="text-destructive sm:col-span-3">
                  {state.lastError}
                  {state.lastErrorAt && <span className="text-muted-foreground"> · {formatRelative(state.lastErrorAt)}</span>}
                </div>
              )}
            </div>
          )}

          {state.connected && !editing && <NseHealthPanel env={state.env} last={state.lastHealth} onDone={load} />}
          {state.connected && state.transactions && !editing && <NseAutomationsPanel />}

          {editing && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Login User ID" required hint="The Member Desk user NSE enabled for API">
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
                  Orders — place purchases, redemptions, SIPs and mandates on NSE from client pages
                </label>
                {form.transactions && (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Holding mode" hint="How the firm's clients hold units">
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

          <div className="flex flex-wrap gap-2">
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
                <Button variant="primary" loading={testing} onClick={test}>
                  Test connection
                </Button>
                <Button onClick={() => setEditing(true)}>Edit</Button>
                {state.transactions && (
                  <>
                    <Button loading={syncing} icon={<RefreshCw className="size-3.5" aria-hidden />} onClick={refreshSchemes}>
                      Load scheme list
                    </Button>
                    <Link href="/dashboard/nse-orders/link-clients" className={buttonClass("secondary")}>
                      Link existing client codes
                    </Link>
                    <Link href="/dashboard/nse-orders" className={buttonClass("ghost")}>
                      NSE orders
                    </Link>
                  </>
                )}
                <Button variant="ghost" onClick={disconnect}>
                  Disconnect
                </Button>
              </>
            )}
          </div>
        </div>
      </CardBody>
    </Card>
  );
}
