"use client";

/**
 * Reusable multi-referral editor — used by the add-client form and the client
 * Referrals section. Each referral captures name, mobile, email, relationship
 * to the client, and a free note. Mirrors NomineesField (no document upload).
 *
 * The name is a lookup over Clients and Leads (2026-12-18): a picked person shows
 * as a linked card whose mobile and email come from their record, and someone not
 * in the CRM can be marked "Add as a new lead" — the lead is made when the
 * referrals are saved (referral-leads.ts). Relationship is picked from a list.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, Loader2, Plus, Search, Trash2, UserCheck, UserPlus, X } from "lucide-react";
import { relationChoices } from "@/lib/investors/referral-relations";
import { newLeadKey, type ReferralDraft } from "./referral-leads";
import { PhoneField } from "@/components/ui/PhoneField";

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
  value: ReferralDraft[];
  onChange: (n: ReferralDraft[]) => void;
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
  function update(i: number, patch: Partial<ReferralDraft>) {
    onChange(value.map((n, idx) => (idx === i ? { ...n, ...patch } : n)));
  }
  function add() {
    onChange([...value, { name: "" }]);
  }
  function remove(i: number) {
    onChange(value.filter((_, idx) => idx !== i));
  }
  function pick(i: number, n: ReferralDraft, h: Hit) {
    setFresh((f) => ({ ...f, [h.id]: { pan: h.pan, mobile: h.phone } }));
    update(i, {
      name: h.name,
      kind: h.kind,
      refId: h.id,
      mobile: h.phone || n.mobile,
      email: h.email || n.email,
      addAsLead: undefined,
      leadKey: undefined,
    });
  }
  /** ✕ on a picked person empties the box (their mobile and email went with them); on a new lead, it stays a typed name. */
  function clear(i: number, n: ReferralDraft) {
    if (n.addAsLead) update(i, { addAsLead: undefined, leadKey: undefined });
    else update(i, { name: "", kind: undefined, refId: undefined, mobile: undefined, email: undefined });
  }

  return (
    <div className="space-y-3">
      {value.length === 0 && (
        <p className="text-xs text-muted-foreground">
          No referrals added yet. Add the people this client referred.
        </p>
      )}

      {value.map((n, i) => {
        const linked = !!(n.refId && n.kind);
        const card = n.refId ? (fresh[n.refId] ?? details?.[n.refId]) : undefined;
        // A chosen person takes the whole row: in the side drawer half a row cut the name to "K…".
        const name = linked || n.addAsLead ? (
          <div className="sm:col-span-2">
          <PickedPerson
            label={detailed ? "Referred client name" : "Name"}
            name={n.name ?? ""}
            kind={n.addAsLead ? "new" : n.kind!}
            facts={n.addAsLead ? "Added as a lead when you save" : [card?.pan, card?.mobile ?? n.mobile].filter(Boolean).join(" · ")}
            href={linked ? (n.kind === "client" ? `/dashboard/investors/${n.refId}` : `/dashboard/leads/${n.refId}`) : null}
            onClear={() => clear(i, n)}
          />
          </div>
        ) : (
          <NameLookup
            label={detailed ? "Referred client name" : "Name"}
            value={n.name ?? ""}
            excludeInvestorId={excludeInvestorId}
            // Typing over a picked person makes it a typed name again.
            onType={(v) => update(i, { name: v, kind: undefined, refId: undefined })}
            onPick={(h) => pick(i, n, h)}
            onAddLead={() => update(i, { addAsLead: true, leadKey: n.leadKey ?? newLeadKey(), kind: undefined, refId: undefined })}
          />
        );
        const relation = (
          <label className="block">
            <div className="text-xs font-medium mb-1">{detailed ? "Relationship" : "Relation with client"}</div>
            <select
              value={n.relation ?? ""}
              onChange={(e) => update(i, { relation: e.target.value || undefined })}
              className="w-full border rounded-md px-2.5 py-1.5 text-sm bg-background"
            >
              <option value="">Select…</option>
              {relationChoices(n.relation).map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
        );
        return (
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
                {name}
                <div>
                  <div className="text-xs font-medium mb-1">PAN card number</div>
                  <input
                    value={card?.pan || ""}
                    readOnly
                    placeholder="Filled when a client is picked"
                    className="w-full border rounded-md px-2.5 py-1.5 text-sm bg-secondary/40 font-mono"
                  />
                </div>
                <Inp
                  type="tel"
                  label="Mobile number"
                  value={n.refId ? (card?.mobile ?? n.mobile ?? "") : (n.mobile ?? "")}
                  // A picked person's number is theirs, from their record; a typed person's is typed.
                  readOnly={!!n.refId}
                  onChange={(v) => update(i, { mobile: v })}
                  placeholder="+919XXXXXXXXX"
                />
                {relation}
                <div className="sm:col-span-2">
                  <div className="text-xs font-medium mb-1">Direct link to profile</div>
                  {linked ? (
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
                <Inp label="Email" value={n.email ?? ""} readOnly={!!n.refId} onChange={(v) => update(i, { email: v })} placeholder="name@example.com" />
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
                {name}
                <Inp
                  type="tel"
                  label="Mobile no"
                  value={n.mobile ?? ""}
                  readOnly={!!n.refId}
                  onChange={(v) => update(i, { mobile: v })}
                  placeholder="+919XXXXXXXXX"
                />
                <Inp
                  label="Email"
                  value={n.email ?? ""}
                  readOnly={!!n.refId}
                  onChange={(v) => update(i, { email: v })}
                  placeholder="name@example.com"
                />
                {relation}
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
        );
      })}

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
 * A person already chosen: a client or lead from the CRM (with a link to their
 * profile), or a name marked to become a new lead. ✕ undoes the choice.
 */
function PickedPerson({
  label,
  name,
  kind,
  facts,
  href,
  onClear,
}: {
  label: string;
  name: string;
  kind: "client" | "lead" | "new";
  facts: string;
  href: string | null;
  onClear: () => void;
}) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");
  const badge =
    kind === "client" ? { text: "Client", cls: "bg-emerald-50 text-emerald-700" }
      : kind === "lead" ? { text: "Lead", cls: "bg-amber-50 text-amber-700" }
        : { text: "New lead", cls: "bg-primary/10 text-primary" };
  return (
    <div className="block">
      <div className="text-xs font-medium mb-1 flex items-center gap-1.5">
        {label}
        {kind !== "new" && (
          <span className="inline-flex items-center gap-1 text-2xs font-normal text-emerald-700">
            <UserCheck className="size-3" /> In CRM
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2 py-1 min-h-9">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/10 text-2xs font-semibold text-primary" aria-hidden>
          {initials || <UserPlus className="size-3" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">{name}</span>
            <span className={`chip text-2xs shrink-0 ${badge.cls}`}>{badge.text}</span>
          </span>
          {facts && <span className="block truncate text-2xs text-muted-foreground">{facts}</span>}
        </span>
        {href && (
          <Link href={href} className="shrink-0 text-xs text-primary hover:underline inline-flex items-center gap-0.5" title="Open their profile">
            Open <ExternalLink className="size-3" />
          </Link>
        )}
        <button type="button" onClick={onClear} className="btn-icon size-7 shrink-0" aria-label={kind === "new" ? "Don't add as a lead" : "Choose someone else"}>
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

/**
 * The Name box with a lookup: type a name, PAN, mobile or email and the matching
 * Clients and Leads drop down (the viewer's own access applies — it is the same
 * search as Ctrl+K). Picking one fills the name, mobile and email. Someone not in
 * the CRM can be added as a new lead from the last line, or simply typed in.
 */
function NameLookup({
  label = "Name",
  value,
  excludeInvestorId,
  onType,
  onPick,
  onAddLead,
}: {
  label?: string;
  value: string;
  excludeInvestorId?: string;
  onType: (v: string) => void;
  onPick: (h: Hit) => void;
  onAddLead: () => void;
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

  const q = value.trim();
  const showList = open && q.length >= 2 && typed.current;
  const searching = busy || asked !== q;

  return (
    <div className="block relative" ref={box}>
      <div className="text-xs font-medium mb-1">{label}</div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          value={value}
          onChange={(e) => {
            typed.current = true;
            setOpen(true);
            onType(e.target.value);
          }}
          onFocus={() => setOpen(true)}
          placeholder="Search a client or lead, or type a new name"
          autoComplete="off"
          className="w-full border rounded-md pl-8 pr-8 py-1.5 text-sm bg-background"
        />
        {busy && <Loader2 className="absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />}
      </div>
      {showList && (
        <div className="absolute left-0 right-0 top-full mt-1 z-20 rounded-md border border-border bg-card shadow-lg max-h-72 overflow-y-auto scrollbar-thin">
          {hits.length === 0 ? (
            <div className="px-3 py-2 text-xs text-muted-foreground">{searching ? "Searching…" : "No client or lead by that name."}</div>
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
          {!searching && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                typed.current = false;
                setOpen(false);
                setHits([]);
                onAddLead();
              }}
              className="w-full text-left px-3 py-2 border-t border-border bg-primary/5 hover:bg-primary/10 text-sm text-primary flex items-center gap-2"
            >
              <UserPlus className="size-3.5 shrink-0" />
              <span className="min-w-0 break-words">Add “{q}” as a new lead</span>
            </button>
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
      {type === "tel" ? (
        <PhoneField value={value} onChange={onChange} readOnly={readOnly} title={readOnly ? "From their record in the CRM" : undefined} />
      ) : (
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        readOnly={readOnly}
        title={readOnly ? "From their record in the CRM" : undefined}
        className={`w-full border rounded-md px-2.5 py-1.5 text-sm ${readOnly ? "bg-secondary/40" : "bg-background"}`}
      />
      )}
    </label>
  );
}
