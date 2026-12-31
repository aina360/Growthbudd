"use client";

import { useCanDelete } from "@/components/common/CanDelete";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, X, Save, Loader2 } from "lucide-react";
import { confirmDialog } from "@/components/ui/ConfirmProvider";

type Value = {
  id: string;
  key: string;
  label: string;
  description?: string | null;
  sortOrder?: number | null;
  isActive: boolean;
  isSystemDefault?: boolean | null;
};

export function MasterValuesEditor({
  masterType,
  initialValues,
}: {
  masterType: string;
  initialValues: Value[];
}) {
  const router = useRouter();
  const canDelete = useCanDelete();
  // Read from the props, so what router.refresh() brings back shows at once.
  const values = initialValues;
  const [adding, setAdding] = useState(false);
  const [newKey, setNewKey] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Business Entry dropdowns: only a name is typed; the server makes the key.
  const nameOnly = masterType === "business_product_type" || masterType === "business_platform" || masterType === "business_associate";

  async function addValue() {
    if ((!newKey && !nameOnly) || !newLabel.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/masters/${masterType}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(nameOnly ? { label: newLabel } : { key: newKey, label: newLabel }),
      });
      const j = await res.json();
      if (!res.ok) {
        setErr(j.error ?? "Add failed");
        return;
      }
      setAdding(false);
      setNewKey("");
      setNewLabel("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(v: Value) {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/masters/${masterType}?key=${encodeURIComponent(v.key)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isActive: !v.isActive }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setErr(j.error ?? "Could not change it");
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function deleteValue(v: Value) {
    if (!(await confirmDialog(fixed ? `Delete the category "${v.label}"? Clients cannot be left in it.` : v.isSystemDefault && !deletable ? "Deactivate this system default?" : `Delete "${v.label}"?`))) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/masters/${masterType}?key=${encodeURIComponent(v.key)}`, { method: "DELETE" });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setErr(j.error ?? "Could not delete it");
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function rename(v: Value, newLabel: string, input?: HTMLInputElement) {
    if (newLabel === v.label) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/masters/${masterType}?key=${encodeURIComponent(v.key)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label: newLabel }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setErr(j.error ?? "Could not save the name");
        if (input) input.value = v.label;
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  // Client categories: the key is the short code a client carries (A, B … PLAT), kept upper case.
  const fixed = masterType === "client_category";
  // Removed for good even when it came with the CRM.
  const deletable = fixed || masterType === "business_platform" || masterType === "business_associate";
  const hint = masterType === "business_product_type"
    ? "A type you add is recorded like Other: you type the item name, with no scheme search or RTA check."
    : masterType === "business_platform"
      ? "Renaming or deleting a platform does not change entries already saved."
      : masterType === "business_associate"
      ? "Renaming or deleting a name does not change entries already saved."
      : null;

  return (
    <div className="border rounded-lg bg-card">
      <div className="border-b px-4 py-2.5 flex items-center justify-between">
        <span className="text-sm font-medium">{values.length} values</span>
        {!adding ? (
          <button
            onClick={() => setAdding(true)}
            className="text-xs rounded-md border px-2.5 py-1 flex items-center gap-1 hover:bg-accent"
          >
            <Plus className="size-3" /> {fixed ? "Add category" : "Add value"}
          </button>
        ) : (
          <div className="flex gap-2">
            {!nameOnly && <input
              value={newKey}
              onChange={(e) => setNewKey(fixed ? e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) : e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"))}
              placeholder={fixed ? "Code, e.g. E" : "key (lowercase)"}
              className="text-xs border rounded px-2 py-1 bg-background font-mono"
            />}
            <input
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder={fixed ? "Name, e.g. Gold" : "Label"}
              className="text-xs border rounded px-2 py-1 bg-background"
            />
            <button
              onClick={addValue}
              disabled={busy || (!nameOnly && !newKey) || !newLabel.trim()}
              className="text-xs rounded bg-primary text-primary-foreground px-2 py-1 disabled:opacity-50"
            >
              {busy ? <Loader2 className="size-3 animate-spin" /> : <Save className="size-3" />}
            </button>
            <button
              onClick={() => {
                setAdding(false);
                setNewKey("");
                setNewLabel("");
                setErr(null);
              }}
              className="text-xs rounded border px-2 py-1"
            >
              <X className="size-3" />
            </button>
          </div>
        )}
      </div>

      {hint && <div className="px-4 py-2 text-xs text-muted-foreground border-b">{hint}</div>}
      {err && <div className="px-4 py-2 text-sm text-rose-600">{err}</div>}

      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground border-b">
          <tr>
            <th className="text-left px-4 py-2 font-medium">{fixed ? "Code" : "Key"}</th>
            <th className="text-left py-2 font-medium">Label</th>
            <th className="text-left py-2 font-medium">Source</th>
            <th className="text-left py-2 font-medium">Status</th>
            <th className="px-4 py-2"></th>
          </tr>
        </thead>
        <tbody>
          {values.map((v) => (
            <tr key={v.id} className={`border-b last:border-0 ${!v.isActive ? "opacity-50" : ""}`}>
              <td className="px-4 py-2 font-mono text-xs">{v.key}</td>
              <td className="py-2">
                <input
                  defaultValue={v.label}
                  onBlur={(e) => rename(v, e.target.value, e.target)}
                  className="bg-transparent border-none outline-none focus:bg-background focus:border focus:rounded px-2 py-1 w-full"
                />
              </td>
              <td className="py-2 text-xs">
                {v.isSystemDefault ? (
                  <span className="text-muted-foreground">system default</span>
                ) : (
                  <span className="text-primary">custom</span>
                )}
              </td>
              <td className="py-2">
                <button
                  onClick={() => toggleActive(v)}
                  className={`text-xs px-2 py-0.5 rounded-full ${
                    v.isActive ? "bg-emerald-50 text-emerald-700" : "bg-secondary text-foreground"
                  }`}
                >
                  {v.isActive ? "active" : "disabled"}
                </button>
              </td>
              <td className="px-4 py-2 text-right">
                {(canDelete || (!deletable && v.isSystemDefault)) && (
                  <button
                    onClick={() => deleteValue(v)}
                    className="text-xs text-rose-600 hover:underline"
                  >
                    {deletable || !v.isSystemDefault ? "Delete" : "Disable"}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
