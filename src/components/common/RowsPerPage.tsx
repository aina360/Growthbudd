"use client";

/**
 * The "records per page" icon of a list: pick how many rows are shown at once.
 * Saved in a cookie (lib/list-rows) so the server page draws that many, and the
 * list goes back to its first page.
 */

import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as Popover from "@radix-ui/react-popover";
import { Check, Loader2, Rows3 } from "lucide-react";
import { MENU_ITEM } from "@/components/ui/menu-item-class";
import { rowChoices, rowsCookieName } from "@/lib/list-rows/core";

/** Page numbers that mean nothing once the page size changes. */
const PAGE_PARAMS = ["page", "upage", "ppage"];

export function RowsPerPage({
  list,
  value,
  fallback,
  reset = [],
}: {
  /** The list's key, the same one its page reads with `rowsPerPage`. */
  list: string;
  value: number;
  /** The list's size before anyone chose. */
  fallback: number;
  /** Other URL params to drop (a cursor, say). */
  reset?: string[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();

  const pick = (n: number) => {
    setOpen(false);
    if (n === value) return;
    document.cookie = `${rowsCookieName(list)}=${n}; path=/; max-age=31536000; samesite=lax`;
    const sp = new URLSearchParams(params.toString());
    let moved = false;
    for (const key of [...PAGE_PARAMS, ...reset]) {
      if (sp.has(key)) {
        sp.delete(key);
        moved = true;
      }
    }
    start(() => {
      const qs = sp.toString();
      if (moved) router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
      router.refresh();
    });
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs hover:bg-accent"
          title="Records per page"
          aria-label={`Records per page: ${value}`}
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Rows3 className="size-3.5" />}
          {value} per page
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="start" sideOffset={6} className="z-50 w-44 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg">
          <p className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">Records per page</p>
          {rowChoices(fallback).map((n) => (
            <button key={n} type="button" onClick={() => pick(n)} aria-pressed={n === value} className={MENU_ITEM}>
              <Check className={`size-4 shrink-0 ${n === value ? "" : "invisible"}`} />
              {n}
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
