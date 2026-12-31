"use client";

/**
 * The searchable insurance company lookup (agency form, policy, claim and
 * commission forms): the companies of the Company master for the side in hand,
 * with "Add new company" for one that is missing.
 *
 * A Radix popover, not the shared Select: its search box must take the focus
 * inside a dialog, which the Select's menu (drawn outside it) cannot.
 */
import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Plus } from "lucide-react";

export function CompanyLookup({ id, value, options, onChange, onAdd, disabled, placeholder }: {
  id?: string;
  value: string;
  options: string[];
  onChange: (name: string) => void;
  /** Opens "Add company", with what was searched for as the name. Left out:
   *  this person may not add one. */
  onAdd?: (searched: string) => void;
  disabled?: boolean;
  placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => o.toLowerCase().includes(q)) : options;

  const pick = (name: string) => {
    onChange(name);
    setOpen(false);
  };

  return (
    <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (o) setQuery(""); }}>
      <Popover.Trigger asChild>
        <button
          type="button" id={id} disabled={disabled}
          className="input-base flex w-full items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span className={`truncate ${value ? "" : "text-muted-foreground"}`}>{value || placeholder}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          data-floating-popup align="start" sideOffset={2} collisionPadding={8}
          className="card-elevated z-[200] w-[var(--radix-popover-trigger-width)] min-w-64 bg-card p-1"
        >
          <input
            autoFocus
            aria-label="Search companies"
            className="w-full rounded-md border border-border px-2 py-1.5 text-xs focus:border-brand-cyan focus:outline-none"
            placeholder="Search company…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (shown[0]) pick(shown[0]);
            }}
          />
          <ul
            className="mt-1 max-h-56 overflow-y-auto overscroll-contain scrollbar-thin"
            // The dialog locks scrolling outside itself, and this list is drawn outside it.
            onWheel={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()}>
            {value && !q && (
              <li>
                <button type="button" onClick={() => pick("")} className="w-full rounded-md px-2.5 py-1.5 text-left text-xs text-muted-foreground hover:bg-secondary">
                  Not set
                </button>
              </li>
            )}
            {shown.map((name) => (
              <li key={name}>
                <button
                  type="button" onClick={() => pick(name)} aria-current={name === value || undefined}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-secondary ${name === value ? "font-semibold" : ""}`}
                >
                  <span>{name}</span>
                  {name === value && <Check className="size-3.5 shrink-0 text-brand-cyan" aria-hidden />}
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="px-2.5 py-2 text-xs text-muted-foreground">No company found.</li>}
          </ul>
          {onAdd && (
            <button
              type="button"
              onClick={() => { setOpen(false); onAdd(query.trim()); }}
              className="mt-1 flex w-full items-center gap-1.5 border-t border-border px-2.5 py-2 text-left text-xs font-medium text-primary hover:bg-secondary"
            >
              <Plus className="size-3.5" aria-hidden /> Add new company
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
