"use client";

/**
 * What the CRM does by itself, one switch each: tasks (lib/tasks/auto.ts), the
 * next review meeting (lib/review-meetings/auto-next.ts) and a Financial task's
 * Business entry (lib/business/auto-entry.ts). Owner only; everyone else sees
 * the state.
 */

import { useState } from "react";
import { Card } from "@/components/ui/Card";
import { notify } from "@/components/ui/Toast";

type Key = "on" | "nextReview" | "businessEntry";
const ROWS: Array<{ key: Key; label: string; note: string }> = [
  { key: "on", label: "Automatic tasks", note: "Follow-ups and reminders the CRM creates by itself. Tasks your team creates are not affected." },
  { key: "nextReview", label: "Automatic next review meeting", note: "Books the client's next review when one is completed. The review due date is kept either way." },
  { key: "businessEntry", label: "Automatic business entries", note: "A Financial task adds a draft to Business Entries. Off, your team adds them; entries already made still follow their task." },
];

export function AutoTasksSwitch({ initial, canEdit }: { initial: Partial<Record<Key, boolean>>; canEdit: boolean }) {
  const [state, setState] = useState(initial);
  const [saving, setSaving] = useState(false);

  async function toggle(key: Key, label: string, next: boolean) {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/auto-tasks", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [key]: next }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(j.error ?? "Could not save");
        return;
      }
      setState((s) => ({ ...s, [key]: next }));
      notify.success(`${label}: ${next ? "on" : "off"}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-3 p-4">
      {ROWS.filter((r) => state[r.key] !== undefined).map((r) => (
        <label key={r.key} className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-1"
            checked={state[r.key]}
            disabled={!canEdit || saving}
            onChange={(e) => toggle(r.key, r.label, e.target.checked)}
          />
          <span>
            <span className="block text-sm font-medium">{r.label}</span>
            <span className="block text-xs text-muted-foreground">{r.note}</span>
          </span>
        </label>
      ))}
      {!canEdit && <p className="text-xs text-muted-foreground">Only the owner can change these.</p>}
    </Card>
  );
}
