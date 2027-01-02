"use client";

/**
 * Small pieces both Evaluation calculators share: the "prepared by" card, a
 * number box that lets you clear it while typing, a slider row, the Download PDF
 * and Copy buttons, and the leverage gauge. Presentation only; the maths is in
 * src/lib/evaluation.
 */

import { useEffect, useId, useState } from "react";
import { Copy, Download } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { toNumber } from "@/lib/evaluation/format";
import type { PdfPayload } from "@/lib/evaluation/pdf-blocks";
import { PhoneField } from "@/components/ui/PhoneField";

export type Prepared = { name: string; arn: string; mobile: string };

export const FIELD_LABEL = "text-2xs uppercase tracking-wide text-muted-foreground font-medium block mb-1";

/** A number box: you can empty it and type a new figure; the value is a clean number. */
export function NumInput({
  value, onChange, label, hint, step = 1, min = 0, max, suffix,
}: {
  value: number; onChange: (n: number) => void; label: string; hint?: string;
  step?: number; min?: number; max?: number; suffix?: string;
}) {
  const id = useId();
  const [text, setText] = useState(String(value));
  // Follow the value when something else changes it (a reset), but not while it already says the same.
  useEffect(() => {
    setText((t) => (toNumber(t) === value ? t : String(value)));
  }, [value]);
  return (
    <div>
      <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
      <div className="relative">
        <input
          id={id}
          type="number"
          inputMode="decimal"
          value={text}
          step={step}
          min={min}
          max={max}
          onChange={(e) => {
            setText(e.target.value);
            let n = toNumber(e.target.value);
            if (max !== undefined) n = Math.min(max, n);
            onChange(n);
          }}
          className={`input-base text-sm w-full ${suffix ? "pr-10" : ""}`}
        />
        {suffix && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none">{suffix}</span>}
      </div>
      {hint !== undefined && <p className="text-2xs text-muted-foreground mt-1 min-h-4">{hint}</p>}
    </div>
  );
}

export function TextInput({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
      <input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="input-base text-sm w-full" />
    </div>
  );
}

export function PreparedBy({ value, onChange }: { value: Prepared; onChange: (p: Prepared) => void }) {
  const mobileId = useId();
  return (
    <div className="card-surface p-4">
      <p className="text-2xs uppercase tracking-wide text-muted-foreground font-semibold mb-3">Prepared by</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <TextInput label="Name" value={value.name} onChange={(name) => onChange({ ...value, name })} />
        <TextInput label="ARN" value={value.arn} onChange={(arn) => onChange({ ...value, arn })} placeholder="ARN-123456" />
        <div>
          <label htmlFor={mobileId} className={FIELD_LABEL}>Mobile</label>
          <PhoneField id={mobileId} value={value.mobile} onChange={(mobile) => onChange({ ...value, mobile })} />
        </div>
      </div>
    </div>
  );
}

export function SliderRow({
  label, value, onChange, min, max, step = 1, display, sub,
}: {
  label: string; value: number; onChange: (n: number) => void; min: number; max: number; step?: number;
  display: string; sub?: string;
}) {
  const id = useId();
  return (
    <div className="py-2.5 border-b border-border/60 last:border-b-0">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm">{label}</label>
        <div className="text-right shrink-0">
          <span className="text-sm font-semibold tabular-nums">{display}</span>
          {sub && <span className="block text-2xs text-muted-foreground tabular-nums">{sub}</span>}
        </div>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, value))}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full mt-1.5 accent-primary"
      />
    </div>
  );
}

/**
 * The PDF is built on the server with the firm's letterhead (POST /api/calculators/pdf)
 * from the blocks a worked-out result gives. One hook so every Evaluation screen
 * downloads the same way.
 */
export function usePdfDownload(prepared: Prepared) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function download(payload: PdfPayload | null, savedAs?: string) {
    if (!payload) return;
    setBusy(true);
    try {
      const inputs = [
        ...(prepared.arn.trim() ? [{ group: "Prepared by", label: "ARN", value: prepared.arn.trim() }] : []),
        ...payload.inputs,
      ];
      const res = await fetch("/api/calculators/pdf", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          calcName: payload.calcName,
          clientName: prepared.name.trim() || null,
          clientMobile: prepared.mobile.trim() || null,
          inputs,
          blocks: payload.blocks,
          ...(payload.labels ? { labels: payload.labels } : {}),
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        toast.error(j.error || "Could not make the PDF. Please try again.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = (savedAs ?? `${prepared.name.trim() || "Evaluation"}-${payload.calcName}`).replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 60) + ".pdf";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success(`${payload.calcName} saved as a PDF.`);
    } catch {
      toast.error("Could not make the PDF. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return { busy, download };
}

/** Download PDF + Copy summary. */
export function ResultActions({
  payload, summary, prepared,
}: { payload: PdfPayload | null; summary: string | null; prepared: Prepared }) {
  const toast = useToast();
  const { busy, download } = usePdfDownload(prepared);

  async function copy() {
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(summary);
      toast.success("Summary copied.");
    } catch {
      toast.error("Could not copy. Your browser may have blocked it.");
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" size="sm" icon={<Copy className="size-4" aria-hidden />} onClick={copy} disabled={!summary}>
        Copy summary
      </Button>
      <Button variant="primary" size="sm" icon={<Download className="size-4" aria-hidden />} onClick={() => download(payload)} loading={busy} disabled={!payload}>
        Download PDF
      </Button>
    </div>
  );
}

// ── Leverage gauge ───────────────────────────────────────────────────────────

const CX = 120;
const CY = 108;
const R = 92;

/** Point on the half circle for a score from 0 (left) to 100 (right). */
function at(score: number, r = R): [number, number] {
  const a = Math.PI * (1 - Math.min(100, Math.max(0, score)) / 100);
  return [CX + r * Math.cos(a), CY - r * Math.sin(a)];
}

function arc(from: number, to: number, r = R): string {
  const [x1, y1] = at(from, r);
  const [x2, y2] = at(to, r);
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

export function LeverageGauge({ score, par }: { score: number | null; par: number }) {
  const [nx, ny] = score === null ? at(0, 70) : at(score, 70);
  const [p1x, p1y] = at(par, R - 14);
  const [p2x, p2y] = at(par, R + 10);
  return (
    <svg viewBox="0 0 240 178" className="w-full max-w-xs mx-auto" role="img" aria-label={score === null ? "Leverage score not worked out yet" : `Leverage score ${score} out of 100, par ${par}`}>
      <path d={arc(0, 39.6)} fill="none" strokeWidth="9" strokeLinecap="butt" className="stroke-rose-200" />
      <path d={arc(40.4, 59.6)} fill="none" strokeWidth="9" strokeLinecap="butt" className="stroke-amber-200" />
      <path d={arc(60.4, 100)} fill="none" strokeWidth="9" strokeLinecap="butt" className="stroke-emerald-200" />
      {score !== null && score > 0 && (
        <path d={arc(0, score)} fill="none" strokeWidth="9" strokeLinecap="round" className="stroke-emerald-700" style={{ opacity: score >= 60 ? 1 : 0.75 }} />
      )}
      <line x1={p1x} y1={p1y} x2={p2x} y2={p2y} strokeWidth="2" className="stroke-foreground" />
      {score !== null && (
        <>
          <line x1={CX} y1={CY} x2={nx} y2={ny} strokeWidth="2.5" strokeLinecap="round" className="stroke-primary" />
          <circle cx={CX} cy={CY} r="5" className="fill-primary" />
        </>
      )}
      <text x={CX} y={CY + 44} textAnchor="middle" className="fill-foreground" style={{ fontSize: 40, fontWeight: 700 }}>
        {score === null ? "–" : score}
      </text>
      <text x={CX} y={CY + 60} textAnchor="middle" className="fill-muted-foreground" style={{ fontSize: 9, letterSpacing: 1 }}>
        OUT OF 100
      </text>
    </svg>
  );
}
