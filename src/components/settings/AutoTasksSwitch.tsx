"use client";

/**
 * What the CRM does by itself, one switch each: tasks (lib/tasks/auto.ts) and
 * the next review meeting (lib/review-meetings/auto-next.ts). Owner only;
 * everyone else sees the state.
 */

import { useState } from "react";
import { Card } from "@/components/ui/Card";
import { notify } from "@/components/ui/Toast";

type Key = "on" | "nextReview";
const ROWS: Array<{ key: Key; label: string; note: string }> = [
  { key: "on", label: "Automatic tasks", note: "Follow-ups and reminders the CRM creates by itself. Tasks your team creates are not affected." },
  { key: "nextReview", label: "Automatic next review meeting", note: "Books the client's next review when one is completed. The review due date is kept either way." },
];

export function AutoTasksSwitch({ initial, canEdit }: { initial: Record<Key, boolean>; canEdit: boolean }) {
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
      {ROWS.map((r) => (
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
