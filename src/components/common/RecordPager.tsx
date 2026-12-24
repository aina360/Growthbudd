"use client";

/**
 * "‹ 3 of 50 ›" on a lead or client page: the next and previous record of the
 * list the person came from, filters and order included. Shown only when this
 * record is in that list.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { listNavKey, parseListNav, placeInList, recordHref, type ListNavModule, type NavPlace } from "@/lib/list-nav/core";

export function RecordPager({ module, id }: { module: ListNavModule; id: string }) {
  const [place, setPlace] = useState<NavPlace | null>(null);
  useEffect(() => {
    try {
      setPlace(placeInList(parseListNav(sessionStorage.getItem(listNavKey(module))), id));
    } catch { setPlace(null); }
  }, [module, id]);

  if (!place || place.total < 2) return null;
  const noun = module === "lead" ? "lead" : "client";
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground print:hidden">
      {place.prev ? (
        <Link href={recordHref(module, place.prev)} data-record-prev className="btn-icon" aria-label={`Previous ${noun}`} title={`Previous ${noun} (K)`}>
          <ChevronLeft className="size-4" />
        </Link>
      ) : (
        <span className="btn-icon opacity-30" aria-hidden><ChevronLeft className="size-4" /></span>
      )}
      <Link href={place.back} className="tabular-nums hover:text-foreground hover:underline" title="Back to the list">
        {place.position.toLocaleString("en-IN")} of {place.total.toLocaleString("en-IN")}
      </Link>
      {place.next ? (
        <Link href={recordHref(module, place.next)} data-record-next className="btn-icon" aria-label={`Next ${noun}`} title={`Next ${noun} (J)`}>
          <ChevronRight className="size-4" />
        </Link>
      ) : (
        <span className="btn-icon opacity-30" aria-hidden><ChevronRight className="size-4" /></span>
      )}
    </span>
  );
}
