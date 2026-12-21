"use client";

/**
 * A custom field of type "Family (lookup)": search the Families module and pick a
 * household. The value kept on the record is the family's CODE (its name when it has
 * none), so exports, the header and global search read it as plain text.
 * Search is GET /api/families?q=, which applies the viewer's Families access.
 */

import { useEffect, useRef, useState } from "react";
import { Loader2, Search, X } from "lucide-react";

type Hit = { id: string; label: string; code: string | null; name: string; head: string | null };

/** What is stored for a family: its code, else its name. */
export const familyFieldValue = (h: { code: string | null; name: string }) => (h.code?.trim() || h.name).trim();

export function FamilyFieldPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Hit | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (value || q.trim().length < 2) { setHits([]); setErr(null); return; }
    const my = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true); setErr(null);
      try {
        const r = await fetch(`/api/families?limit=15&q=${encodeURIComponent(q.trim())}`, { cache: "no-store" });
        if (!r.ok) { if (my === seq.current) { setHits([]); setErr(r.status === 403 ? "You don't have access to search families." : "Couldn't search families."); } return; }
        const j = await r.json();
        if (my !== seq.current) return;
        setHits((j.families ?? []).map((f: any) => {
          const name = String(f.family_name || (f.head_name ? `${f.head_name} Family` : "Family"));
          const code = f.family_code ? String(f.family_code) : null;
          return { id: String(f.id), label: name, code, name, head: f.head_name ?? null };
        }));
      } catch { if (my === seq.current) setErr("Couldn't search families."); } finally { if (my === seq.current) setBusy(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [q, value]);

  if (value) {
    return (
      <div className="flex items-center gap-2 input-base text-sm w-full">
        <span className="flex-1 min-w-0 truncate">
          <span className="font-medium">{value}</span>
          {picked && picked.code && picked.name !== value ? <span className="text-muted-foreground"> · {picked.name}</span> : null}
        </span>
        <button type="button" onClick={() => { onChange(""); setPicked(null); setQ(""); }} className="text-muted-foreground hover:text-foreground" title="Clear" aria-label="Clear family">
          <X className="size-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <Search className="size-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="Search a family by code, name or member…"
        aria-label="Search families"
        className="input-base text-sm w-full pl-8 pr-8"
      />
      {busy && <Loader2 className="size-3.5 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />}
      {open && hits.length > 0 && (
        <ul className="absolute left-0 right-0 z-30 mt-1 card-elevated max-h-64 overflow-y-auto scrollbar-thin py-1">
          {hits.map((h) => (
            <li key={h.id}>
              <button type="button" onMouseDown={(e) => e.preventDefault()}
                onClick={() => { setPicked(h); onChange(familyFieldValue(h)); setQ(""); setHits([]); }}
                className="w-full text-left px-3 py-1.5 hover:bg-secondary">
                <div className="text-sm font-medium">{h.code ? `${h.code} · ` : ""}{h.name}</div>
                {h.head && <div className="text-2xs text-muted-foreground">Head: {h.head}</div>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && !busy && q.trim().length >= 2 && hits.length === 0 && (
        <p className="text-2xs text-muted-foreground mt-1">{err ?? `No family matches “${q.trim()}”.`}</p>
      )}
    </div>
  );
}
