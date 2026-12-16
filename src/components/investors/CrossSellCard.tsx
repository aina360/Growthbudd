"use client";

/**
 * Cross-sell / product-holdings matrix for the Client 360 (Sanchay
 * "Cross Selling" parity). The RM marks which products the client holds
 * (with us / elsewhere), is interested in, or doesn't hold — and the card
 * surfaces the open wallet-share opportunities. Saves to the investor PATCH.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2, Save, Check, TrendingUp, Plus } from "lucide-react";
import { SelectField } from "@/components/ui/SelectField";
import {
  CROSS_SELL_PRODUCTS,
  CROSS_SELL_STATUSES,
  crossSellOpportunities,
  crossSellStatusLabel,
  crossSellStatusTone,
  type CrossSellMap,
} from "@/lib/investors/cross-sell";

export function CrossSellCard({
  investorId,
  initial,
  chips = false,
}: {
  investorId: string;
  initial: CrossSellMap | null;
  /**
   * We Care (flag clientPageTidy): each product is a row of one-click chips
   * that saves at once, instead of nine dropdowns and a Save button. Clicking
   * the chosen chip again clears it.
   */
  chips?: boolean;
}) {
  const router = useRouter();
  const [map, setMap] = useState<CrossSellMap>(initial ?? {});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const opps = crossSellOpportunities(map);

  function setProduct(key: string, val: string) {
    setMap((m) => ({ ...m, [key]: val }));
    setSaved(false);
  }

  async function save(next: CrossSellMap = map) {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/investors/${investorId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ crossSell: next }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setErr(j.error ?? `Failed (${res.status})`);
        return;
      }
      setSaved(true);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border rounded-lg bg-card p-5">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-semibold flex items-center gap-2 text-sm">
          <TrendingUp className="size-4" /> Cross-sell / holdings
        </h2>
        {opps.length > 0 && (
          <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
            {opps.length} opportunit{opps.length === 1 ? "y" : "ies"}
          </span>
        )}
      </div>

      {chips ? (
        <ul className="divide-y divide-border/60">
          {CROSS_SELL_PRODUCTS.map(([key, label]) => (
            <li key={key} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
              <span className="text-sm">{label}</span>
              <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
                {CROSS_SELL_STATUSES.map(([v, l]) => {
                  const on = map[key] === v;
                  return (
                    <button
                      key={v}
                      type="button"
                      disabled={busy}
                      aria-pressed={on}
                      onClick={() => {
                        const next = { ...map };
                        if (on) delete next[key];
                        else next[key] = v;
                        setMap(next);
                        void save(next);
                      }}
                      className={`inline-flex min-h-6 items-center rounded-full border px-2.5 text-xs font-medium transition-colors ${
                        on ? crossSellStatusTone(v) : "border-border text-muted-foreground hover:bg-secondary hover:text-foreground"
                      }`}
                    >
                      {l}
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      ) : (
      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2">
        {CROSS_SELL_PRODUCTS.map(([key, label]) => (
          <div key={key} className="flex items-center justify-between gap-2">
            <span className="text-sm">{label}</span>
            <SelectField
              value={map[key] ?? ""}
              onChange={(e) => setProduct(key, e.target.value)}
              className="text-xs w-40"
            >
              <option value="">Select…</option>
              {CROSS_SELL_STATUSES.map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </SelectField>
          </div>
        ))}
      </div>
      )}

      {opps.length > 0 && (
        <div className="mt-4 pt-3 border-t">
          <div className="text-2xs uppercase tracking-wide text-muted-foreground mb-1.5">
            Wallet-share opportunities — click one to start its journey
          </div>
          <div className="flex flex-wrap gap-1.5">
            {opps.map((o) => (
              <Link
                key={o.key}
                href={`/dashboard/investors/${investorId}?opportunity=new&product=${o.key}#opportunities`}
                scroll={false}
                title={`Start a ${o.label} opportunity`}
                className={`chip text-xs border hover:ring-1 hover:ring-primary/30 ${crossSellStatusTone(o.status)}`}
              >
                <Plus className="size-3" aria-hidden /> {o.label} · {crossSellStatusLabel(o.status)}
              </Link>
            ))}
          </div>
        </div>
      )}

      {chips ? (
        (err || saved || busy) && (
          <div className="mt-2 flex justify-end text-xs">
            {busy ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label="Saving" />
              : err ? <span className="text-destructive">{err}</span>
              : <span className="inline-flex items-center gap-0.5 text-success"><Check className="size-3" /> Saved</span>}
          </div>
        )
      ) : (
      <div className="flex items-center gap-2 justify-end mt-4 pt-3 border-t">
        {err && <span className="text-xs text-rose-600">{err}</span>}
        {saved && <span className="text-xs text-emerald-600 inline-flex items-center gap-0.5"><Check className="size-3" /> Saved</span>}
        <button onClick={() => void save()} disabled={busy} className="btn-primary text-xs inline-flex items-center gap-1">
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save holdings
        </button>
      </div>
      )}
    </div>
  );
}
