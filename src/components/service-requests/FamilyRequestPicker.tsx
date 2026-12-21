"use client";

/**
 * Who a service request is for, when the firm raises them for a household
 * (firm switch serviceRequestForFamily): search a family, then the whole family
 * or the people picked. One request is opened for each person, so it shows on
 * every client's own profile. Households and members come from
 * GET /api/families/lookup, which only returns clients the viewer may open.
 */

import { useEffect, useRef, useState } from "react";
import { Loader2, Search, Trash2 } from "lucide-react";
import type { FamilyLite } from "@/lib/families/lookup";
import { roleLabel } from "@/lib/families/roles";

export type FamilyChoice = { familyId: string; memberIds: string[] | undefined; people: number } | null;

export function FamilyRequestPicker({ onChange }: { onChange: (c: FamilyChoice) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<FamilyLite[]>([]);
  const [busy, setBusy] = useState(false);
  const [family, setFamily] = useState<FamilyLite | null>(null);
  const [whole, setWhole] = useState(true);
  const [chosen, setChosen] = useState<string[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    if (family || q.trim().length < 2) { setFound([]); return; }
    const my = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await fetch(`/api/families/lookup?q=${encodeURIComponent(q.trim())}`, { cache: "no-store" });
        const j = r.ok ? await r.json() : { families: [] };
        if (my === seq.current) setFound(j.families ?? []);
      } catch { if (my === seq.current) setFound([]); } finally { if (my === seq.current) setBusy(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [q, family]);

  // Tell the form who the request is for.
  useEffect(() => {
    if (!family) return onChange(null);
    if (whole) return onChange({ familyId: family.id, memberIds: undefined, people: family.members.length });
    onChange(chosen.length ? { familyId: family.id, memberIds: chosen, people: chosen.length } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [family, whole, chosen]);

  const pick = (f: FamilyLite) => { setFamily(f); setWhole(true); setChosen([]); setQ(""); setFound([]); };
  const clear = () => { setFamily(null); setWhole(true); setChosen([]); };
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  if (!family) {
    return (
      <div className="relative">
        <div className="relative">
          <Search className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search a family by name, code, head or any member…"
            aria-label="Search families"
            className="w-full border rounded-md pl-9 pr-9 py-2 text-sm bg-background"
          />
          {busy && <Loader2 className="size-4 animate-spin absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />}
        </div>
        {found.length > 0 && (
          <ul className="absolute left-0 right-0 z-30 mt-1 card-elevated max-h-72 overflow-y-auto scrollbar-thin py-1">
            {found.map((f) => (
              <li key={f.id}>
                <button type="button" onClick={() => pick(f)} className="w-full text-left px-3 py-2 hover:bg-secondary">
                  <div className="font-semibold text-sm">{f.name}{f.code ? <span className="text-muted-foreground font-normal"> · {f.code}</span> : null}</div>
                  <div className="text-2xs text-muted-foreground truncate">{f.members.map((m) => m.name).join(", ")}</div>
                </button>
              </li>
            ))}
          </ul>
        )}
        {q.trim().length >= 2 && !busy && found.length === 0 && (
          <p className="text-2xs text-muted-foreground mt-1">No family matches “{q.trim()}”.</p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <div className="flex-1 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 min-w-0">
          <div className="font-semibold text-sm truncate">{family.name}</div>
          <div className="text-2xs text-muted-foreground">Family{family.code ? ` · ${family.code}` : ""} · {family.members.length} {family.members.length === 1 ? "person" : "people"}</div>
        </div>
        <button type="button" onClick={clear} className="btn-icon" title="Change family" aria-label="Change family"><Trash2 className="size-3.5" /></button>
      </div>

      <div className="rounded-lg border bg-secondary/30 p-3">
        <div className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground mb-2">This request is for</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          <ChoiceButton active={whole} onClick={() => setWhole(true)} title="Whole family" sub={`All ${family.members.length} people`} />
          <ChoiceButton active={!whole} onClick={() => setWhole(false)} title="Selected persons" sub="Tick who it is for" />
        </div>
        {!whole && (
          <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {family.members.map((m) => (
              <li key={m.id}>
                <label className={`flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-xs cursor-pointer ${chosen.includes(m.id) ? "border-primary bg-primary/5" : "hover:bg-secondary"}`}>
                  <input type="checkbox" className="mt-0.5" checked={chosen.includes(m.id)} onChange={() => toggle(m.id)} />
                  <span className="min-w-0">
                    <span className="font-semibold block truncate">{m.name}</span>
                    <span className="text-2xs text-muted-foreground">{m.isHead ? "Head" : roleLabel(m.familyRole)}{m.isMinor ? " · Minor" : ""}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <p className="text-2xs text-muted-foreground mt-2">
          {!whole && chosen.length === 0
            ? "Tick at least one person."
            : "A separate request is opened for each person, so it shows on every one's own profile."}
        </p>
      </div>
    </div>
  );
}

function ChoiceButton({ active, onClick, title, sub }: { active: boolean; onClick: () => void; title: string; sub: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={`text-left rounded-md border px-2.5 py-1.5 text-xs transition ${active ? "border-primary bg-primary/5" : "border-border hover:bg-secondary"}`}>
      <div className="font-semibold">{title}</div>
      <div className="text-2xs text-muted-foreground">{sub}</div>
    </button>
  );
}
