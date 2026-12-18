"use client";

/**
 * "Automatic tasks" — the firm's one switch for tasks the CRM makes by itself
 * (lib/tasks/auto.ts). Owner only; everyone else sees the state.
 */

import { useState } from "react";
import { Card } from "@/components/ui/Card";
import { notify } from "@/components/ui/Toast";

export function AutoTasksSwitch({ initialOn, canEdit }: { initialOn: boolean; canEdit: boolean }) {
  const [on, setOn] = useState(initialOn);
  const [saving, setSaving] = useState(false);

  async function toggle(next: boolean) {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/auto-tasks", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: next }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(j.error ?? "Could not save");
        return;
      }
      setOn(next);
      notify.success(next ? "Automatic tasks are on" : "Automatic tasks are off");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="p-4">
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          className="mt-1"
          checked={on}
          disabled={!canEdit || saving}
          onChange={(e) => toggle(e.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium">Automatic tasks</span>
          <span className="block text-xs text-muted-foreground">
            Follow-ups and reminders the CRM creates by itself. Tasks your team creates are not affected.
            {!canEdit && " Only the owner can change this."}
          </span>
        </span>
      </label>
    </Card>
  );
}
