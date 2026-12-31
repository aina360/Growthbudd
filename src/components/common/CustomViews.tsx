"use client";

/**
 * A list's saved filters and ready-made views. Inside a filter bar it draws
 * nothing of its own: the bar's Filters panel shows them (SavedFiltersSection)
 * and this hands over the list's ready-made ones. A list whose bar has no filter
 * panel gets the small button with the same list.
 */

import { useContext, useEffect } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ListFilter } from "lucide-react";
import { SavedFiltersHost, SavedFiltersSection, type FilterPreset } from "@/components/common/SavedFilters";

export function CustomViews({
  /** The key the old per-browser views were kept under; they are moved to the server once. */
  viewsKey,
  /** Ready-made views the list ships with (read-only). */
  presets,
}: {
  viewsKey: string;
  presets?: FilterPreset[];
  compact?: boolean;
}) {
  const { register } = useContext(SavedFiltersHost);
  const presetsKey = JSON.stringify(presets ?? []);

  useEffect(() => {
    register?.({ legacyKey: viewsKey, presets: JSON.parse(presetsKey) });
  }, [register, viewsKey, presetsKey]);

  if (register) return null;

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          title="Saved filters"
          aria-label="Saved filters"
          className="inline-flex items-center justify-center rounded-lg border border-border bg-card size-8 hover:bg-secondary"
        >
          <ListFilter className="size-4" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={4} data-floating-popup className="z-[60] w-72 card-elevated bg-card p-1.5">
          <SavedFiltersSection legacyKey={viewsKey} presets={presets} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
