"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";

export type SearchEntry = { href: string; title: string; track: string; text: string };

/** Search every lesson's title, guide and quiz text — "SIP rejection", "nominee", "2FA". */
export function AcademySearch({ entries }: { entries: SearchEntry[] }) {
  const [q, setQ] = useState("");
  const hits = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    if (!words.length) return [];
    return entries
      .map((e) => {
        const title = e.title.toLowerCase();
        const body = e.text.toLowerCase();
        if (!words.every((w) => title.includes(w) || body.includes(w))) return null;
        return { e, score: words.filter((w) => title.includes(w)).length };
      })
      .filter((x): x is { e: SearchEntry; score: number } => !!x)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((x) => x.e);
  }, [q, entries]);

  return (
    <div className="space-y-2">
      <label className="relative block">
        <span className="sr-only">Search lessons</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search lessons — e.g. SIP rejection, nominee, 2FA"
          className="input-base w-full pl-9"
        />
      </label>
      {q.trim().length > 1 && (
        <ul className="card-surface divide-y divide-border">
          {hits.length === 0 ? (
            <li className="px-4 py-3 text-sm text-muted-foreground">No lesson matches “{q.trim()}”.</li>
          ) : (
            hits.map((h) => (
              <li key={h.href}>
                <Link href={h.href} className="block px-4 py-2.5 hover:bg-secondary/60">
                  <div className="text-sm font-medium">{h.title}</div>
                  <div className="text-xs text-muted-foreground">{h.track}</div>
                </Link>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
