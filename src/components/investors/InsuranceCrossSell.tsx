"use client";

/** The client's insurance: what they hold, and each cover to offer next as a lead in one click. */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, Plus, Umbrella } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { InsuranceCrossSell as Data } from "@/lib/insurance/leads/cross-sell";

export function InsuranceCrossSell({ client, data, canAdd }: { client: { id: string; name: string }; data: Data; canAdd: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [made, setMade] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);

  async function addLead(offer: Data["offers"][number]) {
    setBusy(offer.product);
    setErr(null);
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: client.name.slice(0, 120), clientInvestorId: client.id, source: "existing_client",
          insuranceProduct: offer.product, policyNature: "New", notes: `Cross-sell: ${offer.reason}.`,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(j.error ?? "The lead could not be added."); return; }
      setMade((m) => ({ ...m, [offer.product]: j.id }));
      router.refresh();
    } catch {
      setErr("No connection. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card-surface p-5 sm:p-6" aria-label="Insurance cross-sell">
      <h2 className="section-title flex items-center gap-2 border-b border-border/60 pb-3">
        <Umbrella className="size-4 shrink-0 text-muted-foreground" aria-hidden /> Insurance cross-sell
      </h2>
      <div className="flex flex-wrap items-center gap-2 py-3 text-sm">
        <span className="text-muted-foreground">Holds</span>
        {data.held.length === 0 && <span className="text-muted-foreground">no cover on file</span>}
        {data.held.map((h) => (
          <Badge key={h.product} tone="neutral" raw><Check className="size-3" aria-hidden /> {h.product}{h.family ? " · family" : ""}</Badge>
        ))}
      </div>
      {data.offers.length > 0 && (
        <ul className="divide-y divide-border/60 border-t border-border/60">
          {data.offers.map((o) => {
            const lead = o.lead ?? (made[o.product] ? { id: made[o.product], status: "New", canOpen: true } : null);
            return (
              <li key={o.product} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="block font-medium">{o.product}</span>
                  <span className="block text-xs text-muted-foreground">{o.reason}</span>
                </span>
                {lead ? (
                  lead.canOpen
                    ? <Link href={`/dashboard/leads/${lead.id}`} className="shrink-0 font-medium text-primary hover:underline">Lead · {lead.status}</Link>
                    : <span className="shrink-0 text-muted-foreground">Lead · {lead.status}</span>
                ) : canAdd && (
                  <Button size="sm" icon={<Plus className="size-4" />} loading={busy === o.product} disabled={busy !== null}
                    aria-label={`Add a ${o.product} lead`} onClick={() => addLead(o)}>
                    Lead
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {err && <p role="alert" className="pt-2 text-sm text-destructive">{err}</p>}
    </section>
  );
}
