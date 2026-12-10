"use client";

/**
 * Reusable multi-referral editor — used by the add-client form and the client
 * Referrals section. Each referral captures name, mobile, email, relationship
 * to the client, and a free note. Mirrors NomineesField (no document upload).
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, Loader2, Plus, Trash2, UserCheck } from "lucide-react";
import type { Referral } from "@/lib/investors/referral";
import { relationChoices } from "@/lib/investors/referral-relations";

type Hit = {
  kind: "client" | "lead";
  id: string;
  name: string;
  pan: string | null;
  phone: string | null;
  email: string | null;
  detail: string;
};

/** PAN (masked) and mobile of a picked person — from the search hit, or the page for one already saved. */
type Card = { pan: string | null; mobile: string | null };

export function ReferralsField({
  value,
  onChange,
  excludeInvestorId,
  detailed = false,
  details,
}: {
  value: Referral[];
  onChange: (n: Referral[]) => void;
  /** The client the referrals belong to — never offered as their own referral. */
  excludeInvestorId?: string;
  /**
   * The detailed form (a firm switch, lib/investors/referral-details.ts): name searched by name, PAN or
   * mobile, PAN and mobile filled from the person's record, Relationship from a list, a link to the profile.
   */
  detailed?: boolean;
  /** What the page read for the people already saved, by id. */
  details?: Record<string, Card>;
}) {
  // What a pick just brought in, by id, until the page re-reads it after saving.
  const [fresh, setFresh] = useState<Record<string, Card>>({});
  function update(i: number, patch: Partial<Referral>) {
    onChange(value.map((n, idx) => (idx === i ? { ...n, ...patch } : n)));
  }
  function add() {
    onChange([...value, { name: "" }]);
  }
  function remove(i: number) {
    onChange(value.filter((_, idx) => idx !== i));
  }

  return (
    <div className="space-y-3">
      {value.length === 0 && (
        <p className="text-xs text-muted-foreground">
          No referrals added yet. Add the people this client referred.
        </p>
      )}

      {value.map((n, i) => (
        <div key={i} className="rounded-lg border border-border p-3 space-y-2.5 bg-background/40">
          <div className="flex items-center justify-between">
            <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              Referral {i + 1}
            </span>
            <button
              type="button"
              onClick={() => remove(i)}
              className="text-rose-600 hover:text-rose-700 p-1"
              aria-label="Remove referral"
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>

          {detailed ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <NameLookup
                label="Referred client name"
                value={n.name ?? ""}
                linked={n.kind ? (n.kind === "client" ? "Client" : "Lead") : null}
                excludeInvestorId={excludeInvestorId}
                onType={(v) => update(i, { name: v, kind: undefined, refId: undefined })}
                onPick={(h) => {
                  setFresh((f) => ({ ...f, [h.id]: { pan: h.pan, mobile: h.phone } }));
                  update(i, { name: h.name, kind: h.kind, refId: h.id, mobile: h.phone || n.mobile, email: h.email || n.email });
                }}
              />
              <div>
                <div className="text-xs font-medium mb-1">PAN card number</div>
                <input
                  value={(n.refId && (fresh[n.refId]?.pan ?? details?.[n.refId]?.pan)) || ""}
                  readOnly
                  placeholder="Filled when a client is picked"
                  className="w-full border rounded-md px-2.5 py-1.5 text-sm bg-secondary/40 font-mono"
                />
              </div>
              <Inp
                label="Mobile number"
                value={n.refId ? (fresh[n.refId]?.mobile ?? details?.[n.refId]?.mobile ?? n.mobile ?? "") : (n.mobile ?? "")}
                // A picked person's number is theirs, from their record; a typed person's is typed.
                readOnly={!!n.refId}
                onChange={(v) => update(i, { mobile: v })}
                placeholder="+919XXXXXXXXX"
              />
              <label className="block">
                <div className="text-xs font-medium mb-1">Relationship</div>
                <select
                  value={n.relation ?? ""}
                  onChange={(e) => update(i, { relation: e.target.value || undefined })}
                  className="w-full border rounded-md px-2.5 py-1.5 text-sm bg-background"
                >
                  <option value="">Select…</option>
                  {relationChoices(n.relation).map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </label>
              <div className="sm:col-span-2">
                <div className="text-xs font-medium mb-1">Direct link to profile</div>
                {n.refId && n.kind ? (
                  <Link
                    href={n.kind === "client" ? `/dashboard/investors/${n.refId}` : `/dashboard/leads/${n.refId}`}
                    className="inline-flex items-center gap-1 text-sm text-brand-cyan-deep hover:underline"
                  >
                    Open {n.kind === "client" ? "client" : "lead"} profile <ExternalLink className="size-3.5" />
                  </Link>
                ) : (
                  <span className="text-xs text-muted-foreground">The link appears once a client is picked.</span>
                )}
              </div>
              <Inp label="Email" value={n.email ?? ""} onChange={(v) => update(i, { email: v })} placeholder="name@example.com" />
              <label className="block">
                <div className="text-xs font-medium mb-1">Note</div>
                <textarea
                  value={n.note ?? ""}
                  onChange={(e) => update(i, { note: e.target.value })}
                  rows={2}
                  placeholder="Context, interest, or status of this referral"
                  className="w-full border rounded-md px-2.5 py-1.5 text-sm bg-background"
                />
              </label>
            </div>
          ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <NameLookup
              value={n.name ?? ""}
              linked={n.kind ? (n.kind === "client" ? "Client" : "Lead") : null}
              excludeInvestorId={excludeInvestorId}
              // Typing over a picked person makes it a typed name again.
              onType={(v) => update(i, { name: v, kind: undefined, refId: undefined })}
              onPick={(h) =>
                update(i, {
                  name: h.name,
                  kind: h.kind,
                  refId: h.id,
                  mobile: h.phone || n.mobile,
                  email: h.email || n.email,
                })
              }
            />
            <Inp
              label="Mobile no"
              value={n.mobile ?? ""}
              onChange={(v) => update(i, { mobile: v })}
              placeholder="+919XXXXXXXXX"
            />
            <Inp
              label="Email"
              value={n.email ?? ""}
              onChange={(v) => update(i, { email: v })}
              placeholder="name@example.com"
            />
            <Inp
              label="Relation with client"
              value={n.relation ?? ""}
              onChange={(v) => update(i, { relation: v })}
              placeholder="friend / family / colleague / …"
            />
            <label className="block sm:col-span-2">
              <div className="text-xs font-medium mb-1">Note</div>
              <textarea
                value={n.note ?? ""}
                onChange={(e) => update(i, { note: e.target.value })}
                rows={2}
                placeholder="Context, interest, or status of this referral"
                className="w-full border rounded-md px-2.5 py-1.5 text-sm bg-background"
              />
            </label>
          </div>
          )}
        </div>
      ))}

      <button
        type="button"
        onClick={add}
        className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-secondary"
      >
        <Plus className="size-3.5" /> Add referral
      </button>
    </div>
  );
}

/**
 * The Name box with a lookup: type a name, PAN, mobile or email and the matching
 * Clients and Leads drop down (the viewer's own access applies — it is the same
 * search as Ctrl+K). Picking one fills the name, mobile and email. A person not
 * in the CRM can still be typed in whole.
 */
function NameLookup({
  label = "Name",
  value,
  linked,
  excludeInvestorId,
  onType,
  onPick,
}: {
  label?: string;
  value: string;
  linked: string | null;
  excludeInvestorId?: string;
  onType: (v: string) => void;
  onPick: (h: Hit) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hits, setHits] = useState<Hit[]>([]);
  const [asked, setAsked] = useState("");
  const box = useRef<HTMLDivElement>(null);
  // Only a search the person typed is run — never the name a pick just filled in.
  const typed = useRef(false);

  useEffect(() => {
    const q = value.trim();
    if (!typed.current || q.length < 2) {
      setHits([]);
      setBusy(false);
      return;
    }
    setBusy(true);
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/search?q=${encodeURIComponent(q)}&modules=investors,leads&limit=15`, { signal: ctl.signal });
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        const out: Hit[] = [];
        for (const c of j.investors ?? []) {
          if (c.id === excludeInvestorId) continue;
          out.push({
            kind: "client",
            id: c.id,
            name: c.name,
            pan: c.pan_display || c.pan || null,
            phone: c.phone ?? null,
            email: c.email ?? null,
            detail: [c.pan_display || c.pan, c.phone, c.rm_name ? `RM ${c.rm_name}` : null].filter(Boolean).join(" · "),
          });
        }
        for (const l of j.leads ?? []) {
          out.push({
            kind: "lead",
            id: l.id,
            name: l.name,
            pan: l.pan ?? null,
            phone: l.phone ?? null,
            email: l.email ?? null,
            detail: [l.pan, l.phone, l.stage ? String(l.stage).replace(/_/g, " ") : null].filter(Boolean).join(" · "),
          });
        }
        setHits(out);
        setAsked(q);
      } catch {
        if (!ctl.signal.aborted) setHits([]);
      } finally {
        if (!ctl.signal.aborted) setBusy(false);
      }
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [value, excludeInvestorId]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const showList = open && value.trim().length >= 2 && typed.current;

  return (
    <div className="block relative" ref={box}>
      <div className="text-xs font-medium mb-1 flex items-center gap-1.5">
        {label}
        {linked && (
          <span className="inline-flex items-center gap-1 text-2xs font-normal text-emerald-700">
            <UserCheck className="size-3" /> {linked} in CRM
          </span>
        )}
      </div>
      <input
        value={value}
        onChange={(e) => {
          typed.current = true;
          setOpen(true);
          onType(e.target.value);
        }}
        onFocus={() => setOpen(true)}
        placeholder="Search clients & leads by name or PAN"
        autoComplete="off"
        className="w-full border rounded-md px-2.5 py-1.5 text-sm bg-background"
      />
      {busy && <Loader2 className="size-3.5 animate-spin text-muted-foreground absolute right-2.5" style={{ top: 30 }} />}
      {showList && (
        <div className="absolute left-0 right-0 top-full mt-1 z-20 rounded-md border border-border bg-card shadow-lg max-h-64 overflow-y-auto scrollbar-thin">
          {hits.length === 0 ? (
            <div className="px-3 py-2 text-xs text-muted-foreground">
              {busy || asked !== value.trim() ? "Searching…" : "No client or lead found — keep typing to add this person by name."}
            </div>
          ) : (
            hits.map((h) => (
              <button
                key={`${h.kind}:${h.id}`}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  typed.current = false;
                  setOpen(false);
                  setHits([]);
                  onPick(h);
                }}
                className="w-full text-left px-3 py-2 hover:bg-secondary flex items-start justify-between gap-2"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-medium truncate">{h.name}</span>
                  {h.detail && <span className="block text-2xs text-muted-foreground truncate">{h.detail}</span>}
                </span>
                <span
                  className={`chip text-2xs shrink-0 ${h.kind === "client" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}
                >
                  {h.kind === "client" ? "Client" : "Lead"}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function Inp({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  readOnly = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  readOnly?: boolean;
}) {
  return (
    <label className="block">
      <div className="text-xs font-medium mb-1">{label}</div>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        readOnly={readOnly}
        className={`w-full border rounded-md px-2.5 py-1.5 text-sm ${readOnly ? "bg-secondary/40" : "bg-background"}`}
      />
    </label>
  );
}
