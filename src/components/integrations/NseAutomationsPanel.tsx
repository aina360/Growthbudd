"use client";

/**
 * NSE automations on the Settings card: the six NSE recipes
 * (lib/recipes/nse_orders.ts), each added and switched on here through the
 * same workflow APIs the Systems map uses. A recipe lands off; turning it on
 * publishes it.
 */

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/components/ui/ConfirmProvider";

type Recipe = { key: string; name: string; description: string; workflowId: string | null; enabled: boolean; published: boolean };

export function NseAutomationsPanel() {
  const toast = useToast();
  const [recipes, setRecipes] = useState<Recipe[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/integrations/nse-mf/automations", { cache: "no-store" });
    if (res.ok) setRecipes(((await res.json()) as { recipes: Recipe[] }).recipes);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function send(url: string, init: RequestInit) {
    const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json" } });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      toast.error(j.error ?? "Could not save");
    }
    return res.ok;
  }

  async function turnOn(r: Recipe) {
    const yes = await confirmDialog({
      title: `Turn on "${r.name}"?`,
      message: "It runs for every client it applies to. Emails go through your approved template and the compliance check.",
      confirmLabel: "Turn on",
    });
    if (!yes) return;
    setBusy(r.key);
    try {
      let id = r.workflowId;
      let published = r.published;
      if (!id) {
        const res = await fetch(`/api/workflows/${encodeURIComponent(r.key)}/install-recipe`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) return toast.error(j.error ?? "Could not add it");
        id = (j.id ?? j.workflowId ?? null) as string | null;
        published = false;
        if (!id) {
          await load();
          return toast.info("Added — switch it on again");
        }
      }
      const enc = encodeURIComponent(id);
      const ok = published
        ? await send(`/api/workflows/${enc}`, { method: "PATCH", body: JSON.stringify({ enabled: true }) })
        : await send(`/api/workflows/${enc}/publish`, { method: "POST", body: "{}" });
      if (ok) toast.success(`"${r.name}" is on`);
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function turnOff(r: Recipe) {
    if (!r.workflowId) return;
    setBusy(r.key);
    try {
      if (await send(`/api/workflows/${encodeURIComponent(r.workflowId)}`, { method: "PATCH", body: JSON.stringify({ enabled: false }) })) toast.success(`"${r.name}" is off`);
      await load();
    } finally {
      setBusy(null);
    }
  }

  if (!recipes) return null;
  return (
    <div className="space-y-3 border-t pt-4">
      <div className="flex items-center justify-between gap-2">
        <div className="font-medium">Automations</div>
        <div className="text-xs tabular-nums text-muted-foreground">
          {recipes.filter((r) => r.enabled).length} of {recipes.length} on
        </div>
      </div>
      <ul className="divide-y overflow-hidden rounded-md border">
        {recipes.map((r) => (
          <li key={r.key} className="flex items-start justify-between gap-4 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{r.name}</div>
              <div className="text-xs text-muted-foreground">{r.description}</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={r.enabled}
              aria-label={r.name}
              aria-busy={busy === r.key}
              disabled={busy !== null}
              onClick={() => void (r.enabled ? turnOff(r) : turnOn(r))}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 ${r.enabled ? "border-primary bg-primary" : "border-transparent bg-muted-foreground/30"}`}
            >
              <span className={`inline-block size-5 rounded-full bg-white shadow transition-transform ${r.enabled ? "translate-x-5" : "translate-x-0"}`} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
