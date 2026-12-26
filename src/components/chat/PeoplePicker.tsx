"use client";

/** The firm's people with a search box: tap one, or tick several when `chosen` is given. */

import { useEffect, useState } from "react";
import { Check, Search } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { InlineEmpty } from "@/components/common/EmptyState";
import { api, problem } from "@/lib/chat/client";
import type { ChatPerson } from "@/lib/chat/rules";

export function PeoplePicker({ chosen, exclude = [], disabled, onPick }: {
  chosen?: string[];
  exclude?: string[];
  disabled?: boolean;
  onPick: (p: ChatPerson) => void;
}) {
  const [people, setPeople] = useState<ChatPerson[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    let on = true;
    api<{ people: ChatPerson[] }>("/people").then((r) => on && setPeople(r.people), (e) => on && setError(problem(e)));
    return () => { on = false; };
  }, []);

  const find = q.trim().toLowerCase();
  const shown = (people ?? []).filter((p) => !exclude.includes(p.id) && (!find || `${p.name} ${p.role}`.toLowerCase().includes(find)));

  return (
    <>
      <label className="relative mx-3 my-2 block shrink-0">
        <span className="sr-only">Search people</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" className="input-base" style={{ paddingLeft: "2.25rem" }} autoComplete="off" />
      </label>
      <ul className="min-h-0 flex-1 overflow-y-auto pb-2">
        {error ? <li className="px-4 py-3 text-sm text-destructive">{error}</li>
          : !people ? <li className="px-4 py-3 text-sm text-muted-foreground">Loading…</li>
          : !shown.length ? <li className="px-4 py-3"><InlineEmpty message={q ? "Nobody by that name." : "Nobody else to add."} /></li>
          : shown.map((p) => {
            const on = chosen?.includes(p.id);
            return (
              <li key={p.id}>
                <button type="button" disabled={disabled} onClick={() => onPick(p)} aria-pressed={chosen ? !!on : undefined}
                  className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-secondary/60 disabled:opacity-60">
                  <Avatar name={p.name} src={p.avatarUrl} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{p.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{p.role}</span>
                  </span>
                  {chosen && (
                    <span className={`grid size-5 shrink-0 place-items-center rounded-full border ${on ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>
                      {on && <Check className="size-3" />}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
      </ul>
    </>
  );
}
