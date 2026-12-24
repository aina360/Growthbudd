"use client";

/** Remembers this list's order for the record pages' Next / Previous (lib/list-nav). Renders nothing. */
import { useEffect } from "react";
import { listNavKey, type ListNav, type ListNavModule } from "@/lib/list-nav/core";

export function ListNavMemory({ module, nav }: { module: ListNavModule; nav: ListNav | null }) {
  const packed = nav ? JSON.stringify(nav) : null;
  useEffect(() => {
    try {
      if (packed) sessionStorage.setItem(listNavKey(module), packed);
      else sessionStorage.removeItem(listNavKey(module));
    } catch { /* private window: no Next / Previous */ }
  }, [module, packed]);
  return null;
}
