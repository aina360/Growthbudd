"use client";

/** The firm's proposal rules (lib/proposals/settings-core.ts). */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { FormActions } from "@/components/ui/FormActions";
import { SelectField } from "@/components/ui/SelectField";
import { notify } from "@/components/ui/Toast";
import { SchemeAutocomplete } from "@/components/mf/SchemeAutocomplete";
import { CAP_LABELS, type CapClass, type ModelPortfolio, type ProposalSettings } from "@/lib/proposals/settings-core";

const CLASSES: CapClass[] = ["equity", "hybrid", "debt", "gold", "other"];
const PROFILES = [
  ["", "Any profile"],
  ["conservative", "Conservative"],
  ["moderate", "Moderate"],
  ["aggressive", "Aggressive"],
  ["very_aggressive", "Very aggressive"],
] as const;

const newId = () => Math.random().toString(36).slice(2, 10);

export function ProposalSettingsForm({ initial }: { initial: ProposalSettings }) {
  const router = useRouter();
  const [s, setS] = useState<ProposalSettings>(initial);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(s) !== saved;

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/proposals", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ settings: s }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Could not save");
      setS(j.settings);
      setSaved(JSON.stringify(j.settings));
      notify.success("Proposal rules saved.");
      router.refresh();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  const setCap = (k: CapClass, v: number) => setS((x) => ({ ...x, returnCaps: { ...x.returnCaps, [k]: v } }));
  const setPortfolio = (i: number, p: ModelPortfolio) => setS((x) => ({ ...x, modelPortfolios: x.modelPortfolios.map((q, j) => (j === i ? p : q)) }));

  return (
    <div className="card-surface">
      <div className="space-y-8 p-5 sm:p-6">
        <section className="space-y-3">
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1" checked={s.returnCaps.enabled} onChange={(e) => setS((x) => ({ ...x, returnCaps: { ...x.returnCaps, enabled: e.target.checked } }))} />
            <span>
              <span className="block font-medium">Cap the expected return an RM may assume</span>
              <span className="block text-sm text-muted-foreground">A proposal above the cap cannot be saved.</span>
            </span>
          </label>
          {s.returnCaps.enabled && (
            <div className="flex flex-wrap gap-4 pl-7">
              {CLASSES.map((k) => (
                <label key={k} className="block">
                  <span className="text-2xs font-medium text-muted-foreground">{CAP_LABELS[k]}</span>
                  <span className="mt-1 flex items-center gap-1">
                    <input
                      type="number" min={0} max={30} step={0.5}
                      className="input-base w-20 text-right tabular-nums"
                      value={s.returnCaps[k]}
                      onChange={(e) => setCap(k, Number(e.target.value) || 0)}
                    />
                    <span className="text-sm text-muted-foreground">% a year</span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-3">
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1" checked={s.rejectNeedsReason} onChange={(e) => setS((x) => ({ ...x, rejectNeedsReason: e.target.checked }))} />
            <span>
              <span className="block font-medium">A scheme the firm rated Reject needs a reason</span>
              <span className="block text-sm text-muted-foreground">From Schemes → Evaluate. The reason is kept with the proposal.</span>
            </span>
          </label>
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1" checked={s.acceptOtp} onChange={(e) => setS((x) => ({ ...x, acceptOtp: e.target.checked }))} />
            <span>
              <span className="block font-medium">Client confirms acceptance with a code</span>
              <span className="block text-sm text-muted-foreground">A 6-digit code is emailed to the client before their acceptance is recorded.</span>
            </span>
          </label>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-medium">Model portfolios</h2>
            <Button
              variant="secondary"
              onClick={() => setS((x) => ({ ...x, modelPortfolios: [...x.modelPortfolios, { id: newId(), name: "", profile: "", lines: [] }] }))}
              disabled={s.modelPortfolios.length >= 30}
            >
              <Plus className="size-3.5" /> Add
            </Button>
          </div>
          {s.modelPortfolios.length === 0 && <p className="text-sm text-muted-foreground">None yet.</p>}
          {s.modelPortfolios.map((p, i) => (
            <PortfolioEditor
              key={p.id}
              p={p}
              onChange={(q) => setPortfolio(i, q)}
              onRemove={() => setS((x) => ({ ...x, modelPortfolios: x.modelPortfolios.filter((_, j) => j !== i) }))}
            />
          ))}
        </section>
      </div>
      <FormActions status={dirty ? "Unsaved changes" : "All changes saved"}>
        <Button variant="primary" onClick={save} loading={saving} disabled={!dirty || saving}>Save</Button>
      </FormActions>
    </div>
  );
}

function PortfolioEditor({ p, onChange, onRemove }: { p: ModelPortfolio; onChange: (p: ModelPortfolio) => void; onRemove: () => void }) {
  const sum = p.lines.reduce((s, l) => s + (Number(l.weightPct) || 0), 0);
  return (
    <div className="rounded-xl border border-border/70 p-4 space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block grow">
          <span className="text-2xs font-medium text-muted-foreground">Name</span>
          <input value={p.name} onChange={(e) => onChange({ ...p, name: e.target.value })} placeholder="Moderate — core" className="input-base text-sm mt-1 w-full" />
        </label>
        <label className="block">
          <span className="text-2xs font-medium text-muted-foreground">For</span>
          <SelectField value={p.profile} onChange={(e) => onChange({ ...p, profile: e.target.value })} className="input-base text-sm mt-1">
            {PROFILES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </SelectField>
        </label>
        <button type="button" onClick={onRemove} className="btn-icon hover:text-rose-600" aria-label="Remove this model portfolio">
          <Trash2 className="size-3.5" />
        </button>
      </div>
      <ul className="space-y-2">
        {p.lines.map((l, i) => (
          <li key={`${l.schemeCode ?? l.schemeName}-${i}`} className="flex items-center gap-2">
            <span className="min-w-0 grow text-sm break-words">{l.schemeName}</span>
            <input
              type="number" min={1} max={100}
              value={l.weightPct}
              onChange={(e) => onChange({ ...p, lines: p.lines.map((x, j) => (j === i ? { ...x, weightPct: Number(e.target.value) || 0 } : x)) })}
              className="input-base w-20 text-right tabular-nums text-sm"
              aria-label={`Weight of ${l.schemeName}`}
            />
            <span className="text-sm text-muted-foreground">%</span>
            <button type="button" onClick={() => onChange({ ...p, lines: p.lines.filter((_, j) => j !== i) })} className="btn-icon hover:text-rose-600" aria-label={`Remove ${l.schemeName}`}>
              <Trash2 className="size-3.5" />
            </button>
          </li>
        ))}
      </ul>
      {p.lines.length < 15 && (
        <SchemeAutocomplete
          key={p.lines.length}
          plan="regular"
          placeholder="Add a scheme from your Scheme Master…"
          onSelect={(sch) =>
            onChange({
              ...p,
              lines: [...p.lines, { schemeName: sch.schemeName, schemeCode: sch.schemeCode, amcName: sch.amc ?? undefined, category: sch.category ?? undefined, weightPct: 0 }],
            })
          }
        />
      )}
      <p className={`text-2xs ${Math.abs(sum - 100) < 0.01 ? "text-muted-foreground" : "text-destructive"}`}>
        Weights add up to {sum}%{Math.abs(sum - 100) < 0.01 ? "" : " — they must add up to 100%"}.
      </p>
    </div>
  );
}
