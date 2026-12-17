"use client";

/**
 * "Model portfolio" on the Recommend step: pick one of the firm's baskets
 * (Settings → Proposals), say SIP or lumpsum and the total, and it becomes
 * one line per scheme, split by the basket's weights. The lines are then
 * ordinary lines — edit or remove any of them.
 */

import { useMemo, useState } from "react";
import type { ProposalLineItem } from "@/db/schema/proposals";
import type { ModelPortfolio } from "@/lib/proposals/settings-core";
import { SelectField } from "@/components/ui/SelectField";
import { Button } from "@/components/ui/Button";

export function ModelPortfolioPicker({
  portfolios, profile, onAdd, onCancel,
}: {
  portfolios: ModelPortfolio[];
  /** The client's risk category — the matching basket is offered first. */
  profile: string | null;
  onAdd: (lines: ProposalLineItem[]) => void;
  onCancel: () => void;
}) {
  const sorted = useMemo(
    () => [...portfolios].sort((a, b) => Number(b.profile === profile) - Number(a.profile === profile)),
    [portfolios, profile]
  );
  const [id, setId] = useState(sorted[0]?.id ?? "");
  const [mode, setMode] = useState<"sip" | "lumpsum">("sip");
  const [amount, setAmount] = useState<number | "">("");
  const p = sorted.find((x) => x.id === id);
  const total = Number(amount) || 0;

  function add() {
    if (!p || !(total > 0)) return;
    // Round each line to ₹100 for a SIP / ₹1,000 for a lumpsum; the last line takes the remainder.
    const step = mode === "sip" ? 100 : 1000;
    let left = total;
    const lines = p.lines.map((l, i): ProposalLineItem => {
      const share = i === p.lines.length - 1 ? left : Math.round((total * l.weightPct) / 100 / step) * step;
      left -= share;
      return {
        kind: "mf",
        schemeName: l.schemeName,
        schemeCode: l.schemeCode,
        amcName: l.amcName,
        category: l.category,
        planType: "regular",
        recommendationType: mode,
        ...(mode === "sip" ? { monthlyAmount: share } : { lumpsum: share }),
        notes: `From the firm's "${p.name}" model portfolio (${l.weightPct}%).`,
      };
    });
    onAdd(lines);
  }

  return (
    <div className="rounded-xl border border-border/70 p-4 space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <label className="block">
          <span className="text-2xs font-medium text-muted-foreground">Model portfolio</span>
          <SelectField value={id} onChange={(e) => setId(e.target.value)} className="input-base text-sm mt-1">
            {sorted.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}{x.profile === profile && profile ? " — matches the client's profile" : ""}
              </option>
            ))}
          </SelectField>
        </label>
        <label className="block">
          <span className="text-2xs font-medium text-muted-foreground">As</span>
          <SelectField value={mode} onChange={(e) => setMode(e.target.value as "sip" | "lumpsum")} className="input-base text-sm mt-1">
            <option value="sip">Monthly SIP</option>
            <option value="lumpsum">Lumpsum</option>
          </SelectField>
        </label>
        <label className="block">
          <span className="text-2xs font-medium text-muted-foreground">Total ({mode === "sip" ? "₹/mo" : "₹"})</span>
          <input type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value === "" ? "" : Number(e.target.value))} className="input-base text-sm mt-1" />
        </label>
      </div>
      {p && (
        <ul className="text-xs space-y-0.5">
          {p.lines.map((l) => (
            <li key={l.schemeName} className="flex justify-between gap-3">
              <span className="min-w-0 break-words">{l.schemeName}</span>
              <span className="tabular-nums text-muted-foreground shrink-0">
                {l.weightPct}%{total > 0 ? ` · ₹${Math.round((total * l.weightPct) / 100).toLocaleString("en-IN")}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2 justify-end">
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button variant="secondary" onClick={add} disabled={!p || !(total > 0)}>Add {p?.lines.length ?? 0} lines</Button>
      </div>
    </div>
  );
}
