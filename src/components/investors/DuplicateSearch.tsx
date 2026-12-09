"use client";

/**
 * Find Duplicates — the search box. The text lives in the address (`?q=`), so
 * the server filters the groups and a link keeps the search; typing waits a
 * moment before asking, and the tab you are on is kept.
 */

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, Search, X } from "lucide-react";

export function DuplicateSearch({ initial }: { initial: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [value, setValue] = useState(initial);
  const [pending, start] = useTransition();
  const last = useRef(initial);

  // Back / forward or a link changed the address: follow it.
  useEffect(() => {
    if (initial !== last.current) { last.current = initial; setValue(initial); }
  }, [initial]);

  useEffect(() => {
    const q = value.trim();
    if (q === last.current.trim()) return;
    const t = setTimeout(() => {
      last.current = q;
      const next = new URLSearchParams(params.toString());
      if (q) next.set("q", q); else next.delete("q");
      const qs = next.toString();
      start(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
    }, 350);
    return () => clearTimeout(t);
    // params is read when the timer fires; the typed value is what restarts it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <div className="relative max-w-xl">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Search by name, PAN, mobile number or email"
        aria-label="Search duplicate groups by client name, PAN, mobile number or email"
        autoComplete="off"
        className="input-base w-full pl-9 pr-9"
      />
      <span className="absolute right-2 top-1/2 -translate-y-1/2">
        {pending ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Searching" />
        ) : value ? (
          <button type="button" onClick={() => setValue("")} className="btn-icon" aria-label="Clear search">
            <X className="size-4" aria-hidden />
          </button>
        ) : null}
      </span>
    </div>
  );
}
