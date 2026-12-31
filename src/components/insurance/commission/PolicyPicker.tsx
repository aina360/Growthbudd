"use client";

/** The policy a commission is on: typed for, then picked from the policies this person sees. */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { PolicyChoice } from "@/lib/insurance/commission/list";
import { API, messageOf, send } from "./api";

export type PickedPolicy = { id: string | null; policyNumber: string | null; holder: string | null; insurer: string | null };

export function PolicyPicker({ id, picked, onPick, locked }: {
  id: string; picked: PickedPolicy | null; onPick: (p: PolicyChoice) => void;
  /** Opened from the policy itself: it cannot be changed. */
  locked?: boolean;
}) {
  const [searching, setSearching] = useState(!picked);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<PolicyChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const term = q.trim();
    setFound(null);
    setError(null);
    if (!searching || term.length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      send<{ policies: PolicyChoice[] }>(`${API}/policies?q=${encodeURIComponent(term)}`, "GET")
        .then((j) => { if (live) setFound(j.policies); })
        .catch((e) => { if (live) setError(messageOf(e)); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, searching]);

  if (!searching && picked) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border bg-secondary/40 px-3 py-2">
        <div className="min-w-0 text-sm">
          <div className="truncate font-medium">{picked.holder ?? "No client"}</div>
          <div className="truncate text-xs text-muted-foreground">{[picked.policyNumber ?? "No policy number", picked.insurer].filter(Boolean).join(" · ")}</div>
        </div>
        {!locked && <Button id={id} size="sm" variant="ghost" onClick={() => { setSearching(true); setQ(""); }}>Change</Button>}
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <input
        id={id} className="input-base" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)}
        placeholder="Client name, policy number or insurer"
        // Enter picks the only match; it never submits a half-filled form.
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (found?.length === 1) { onPick(found[0]); setSearching(false); } } }}
      />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {q.trim().length >= 2 && !error && (
        <ul className="max-h-52 divide-y overflow-y-auto rounded-lg border">
          {!found && <li className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden /> Searching…</li>}
          {found?.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No policy matches.</li>}
          {found?.map((p) => (
            <li key={p.id}>
              <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-secondary" onClick={() => { onPick(p); setSearching(false); }}>
                <span className="block truncate font-medium">{p.holder ?? "No client"}</span>
                <span className="block truncate text-xs text-muted-foreground">{[p.policyNumber ?? "No policy number", p.insurer, p.product].join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
