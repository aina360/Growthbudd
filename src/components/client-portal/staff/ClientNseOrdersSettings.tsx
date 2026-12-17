"use client";

/** Settings → Client login → "Orders through NSE": may clients place NSE orders themself, which, and up to what amount. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { CLIENT_NSE_KINDS, CLIENT_NSE_KIND_LABEL, type ClientNseKind, type ClientNseSettings } from "@/lib/client-portal/nse-core";

export function ClientNseOrdersSettings({ initial, nseConnected }: { initial: ClientNseSettings; nseConnected: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [s, setS] = useState(initial);
  const [max, setMax] = useState(String(initial.maxAmount));
  const [busy, setBusy] = useState(false);

  async function save(next: ClientNseSettings) {
    setBusy(true);
    const res = await fetch("/api/settings/client-login", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ nseOrders: next }),
    });
    setBusy(false);
    if (!res.ok) return toast.error("Could not save", "Please try again.");
    setS(next);
    toast.success("Saved");
    router.refresh();
  }

  const toggleKind = (k: ClientNseKind) => setS((x) => ({ ...x, kinds: x.kinds.includes(k) ? x.kinds.filter((y) => y !== k) : [...x.kinds, k] }));

  return (
    <Card>
      <CardHeader
        title="Orders through NSE"
        subtitle={nseConnected ? "Clients invest, start SIPs or withdraw from their login, and approve each order on NSE's page." : "Connect NSE MF Invest with Orders ticked (Settings → Integrations) first."}
      />
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="font-semibold">{s.enabled ? "On" : "Off"}</div>
          <Button
            variant={s.enabled ? "secondary" : "primary"}
            loading={busy}
            disabled={!nseConnected && !s.enabled}
            onClick={() => save({ ...s, enabled: !s.enabled, maxAmount: Number(max) || s.maxAmount })}
          >
            {s.enabled ? "Switch off" : "Switch on"}
          </Button>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Clients may</legend>
          {CLIENT_NSE_KINDS.map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={s.kinds.includes(k)} onChange={() => toggleKind(k)} />
              {CLIENT_NSE_KIND_LABEL[k]}
            </label>
          ))}
        </fieldset>
        <Field label="Largest order a client may place (₹)" hint="Larger orders go through the relationship manager.">
          {(id, d) => (
            <input id={id} aria-describedby={d} inputMode="numeric" className="input-base w-full max-w-xs" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ""))} />
          )}
        </Field>
        <Button variant="secondary" loading={busy} onClick={() => save({ ...s, maxAmount: Number(max) || s.maxAmount })}>
          Save
        </Button>
        <p className="text-xs text-muted-foreground">
          Each order is execution-only: the client confirms they act without the firm&apos;s advice, and it goes to NSE with no EUIN.
        </p>
      </CardBody>
    </Card>
  );
}
