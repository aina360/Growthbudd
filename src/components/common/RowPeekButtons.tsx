"use client";

/** Notes and quick view beside the name in a list row, where no column can push them off the screen. */
import { Eye, StickyNote } from "lucide-react";
import type { QuickViewTab } from "@/components/common/QuickViewPanel";

export function RowPeekButtons({ name, onOpen }: { name: string; onOpen: (tab: QuickViewTab) => void }) {
  return (
    <span className="ml-auto inline-flex shrink-0 items-center" data-no-row-nav>
      <button type="button" onClick={() => onOpen("notes")} className="btn-icon text-muted-foreground" aria-label={`Notes on ${name}`} title="Notes">
        <StickyNote className="size-4" />
      </button>
      <button type="button" onClick={() => onOpen("overview")} className="btn-icon text-muted-foreground" aria-label={`Quick view of ${name}`} title="Quick view">
        <Eye className="size-4" />
      </button>
    </span>
  );
}
