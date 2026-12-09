/**
 * AINA Academy pieces shared by the server pages (no "use client": nothing
 * here holds state).
 */

import type { ReactNode } from "react";
import { Building2, Cog, Compass, Handshake, LayoutGrid, Settings, Shield, ShieldCheck, TrendingUp, type LucideIcon } from "lucide-react";
import type { Track } from "@/lib/academy/types";

const ICONS: Record<Track["icon"], LucideIcon> = { Compass, TrendingUp, LayoutGrid, Settings, Handshake, Cog, Building2, Shield, ShieldCheck };

export function TrackIcon({ icon, className }: { icon: Track["icon"]; className?: string }) {
  const I = ICONS[icon] ?? Compass;
  return <I className={className} aria-hidden />;
}

/** A small progress ring: `done` of `total`. */
export function ProgressRing({ done, total, size = 44 }: { done: number; total: number; size?: number }) {
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  const pct = total ? done / total : 0;
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }} aria-label={`${done} of ${total} lessons passed`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={5} className="stroke-secondary" />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={5} strokeLinecap="round"
          className={pct >= 1 ? "stroke-emerald-500" : "stroke-primary"}
          strokeDasharray={c} strokeDashoffset={c * (1 - pct)}
        />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-2xs font-semibold tabular-nums">
        {done}/{total}
      </span>
    </span>
  );
}

/** Plain text with `**bold**` as the only mark. */
export function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("**") && p.endsWith("**") ? <strong key={i} className="font-semibold text-foreground">{p.slice(2, -2)}</strong> : p
      )}
    </>
  );
}

export function GuideSection({ title, icon, children }: { title: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h2 className="section-title flex items-center gap-2">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

export const minutesLabel = (m: number) => `${m} min`;
