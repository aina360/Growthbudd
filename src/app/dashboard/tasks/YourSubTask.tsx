"use client";

import { CheckCircle2, Loader2 } from "lucide-react";
import { subTaskStatus, type TaskChecklistItem } from "@/db/schema";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

/** The viewer's own sub-tasks, at the top of the task, each with one Done button (lib/tasks/own-step). */
export function YourSubTask({ steps, busy, onDone }: {
  steps: TaskChecklistItem[];
  busy: boolean;
  onDone: (id: string, done: boolean) => void;
}) {
  if (!steps.length) return null;
  return (
    <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
      <div className="text-xs font-semibold text-foreground">{steps.length === 1 ? "Your sub-task" : "Your sub-tasks"}</div>
      {steps.map((c) => {
        const done = subTaskStatus(c) === "completed";
        return (
          <div key={c.id} className="flex flex-wrap items-center gap-2">
            <span className={`min-w-0 flex-1 text-sm ${done ? "text-muted-foreground line-through" : "font-medium"}`}>{c.text}</span>
            {done ? (
              <>
                <Badge tone="success">Done</Badge>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => onDone(c.id, false)}>Undo</Button>
              </>
            ) : (
              <Button size="sm" disabled={busy} onClick={() => onDone(c.id, true)}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />} Mark done
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
