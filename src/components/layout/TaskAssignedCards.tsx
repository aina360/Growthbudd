"use client";

/**
 * "New task for you" cards — the in-CRM pop-up for a task someone else
 * assigned to the viewer (notification kind task.assigned).
 *
 * The general alert is a toast that fades after a few seconds, so a person
 * working on another page, tab or app missed it. These cards stay on screen,
 * on every CRM page, until the person opens the task or presses Later.
 * Mounted by NotificationBell, which already polls and decides what is new.
 */

import { ClipboardList, X } from "lucide-react";
import { buttonClass } from "@/components/ui/button-class";

export type TaskCard = { id: string; title: string; body?: string | null; href: string; urgent: boolean };

export function TaskAssignedCards({
  cards,
  onOpen,
  onLater,
}: {
  cards: TaskCard[];
  onOpen: (c: TaskCard) => void;
  onLater: (c: TaskCard) => void;
}) {
  if (!cards.length) return null;
  return (
    <div className="fixed right-4 top-20 z-[60] flex w-80 max-w-full flex-col gap-2 print:hidden" aria-live="polite">
      {cards.slice(0, 3).map((c) => (
        <div
          key={c.id}
          role="alertdialog"
          aria-label={c.title}
          className={`card-surface p-4 shadow-lg ${c.urgent ? "border-warning/50" : ""}`}
        >
          <div className="flex items-start gap-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
              <ClipboardList className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">New task for you</div>
              <div className="mt-0.5 break-words text-sm font-semibold">{c.title.replace(/^(New task|Task assigned):\s*/, "")}</div>
              {c.body && <div className="mt-0.5 text-xs text-muted-foreground">{c.body}</div>}
            </div>
            <button type="button" onClick={() => onLater(c)} className="btn-icon -mr-1 -mt-1 size-7" aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => onLater(c)} className={buttonClass("ghost", "sm")}>Later</button>
            <button type="button" onClick={() => onOpen(c)} className={buttonClass("primary", "sm")}>Open task</button>
          </div>
        </div>
      ))}
      {cards.length > 3 && (
        <div className="card-surface px-4 py-2 text-xs text-muted-foreground shadow-lg">
          +{cards.length - 3} more new tasks — see the bell
        </div>
      )}
    </div>
  );
}
