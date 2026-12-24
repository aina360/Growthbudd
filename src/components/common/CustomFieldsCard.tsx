"use client";

/**
 * Renders a firm's MFD-defined custom fields for a lead / client on the detail
 * page, editable inline. Renders nothing when the firm has defined no fields.
 */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save, SlidersHorizontal } from "lucide-react";
import { CustomFieldInputs, groupBySection, missingRequired, type CustomFieldDef } from "@/components/common/CustomFieldInputs";
import { settleHidden, shownFields } from "@/lib/custom-fields/visibility";

type Def = CustomFieldDef;

export function CustomFieldsCard({
  entity,
  recordId,
  initialValues,
  hideKeys,
}: {
  entity: "lead" | "investor";
  recordId: string;
  initialValues?: Record<string, any> | null;
  /** Fields the page draws elsewhere (Group Code): left out here, and Save does not touch them. */
  hideKeys?: string[];
}) {
  const router = useRouter();
  const [defs, setDefs] = useState<Def[] | null>(null);
  const [values, setValues] = useState<Record<string, any>>(initialValues ?? {});
  const [stored, setStored] = useState<Record<string, any>>(initialValues ?? {});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/settings/custom-fields?entity=${entity}`)
      .then((r) => r.json())
      .then((j) => { if (alive) setDefs(Array.isArray(j.fields) ? j.fields : []); })
      .catch(() => { if (alive) setDefs([]); });
    return () => { alive = false; };
  }, [entity]);

  const shown = defs?.filter((d) => !hideKeys?.includes(d.key)) ?? [];
  if (shown.length === 0) return null; // no fields to show

  async function save() {
    setBusy(true); setErr(null);
    try {
      const miss = missingRequired(shown, values);
      if (miss) { setErr(`${miss.label} is required.`); return; }
      const res = await fetch("/api/custom-fields/values", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ entity, recordId, values: settleHidden(shown, values, stored), only: hideKeys?.length ? shown.map((d) => d.key) : undefined }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(j.error ?? "Couldn't save."); return; }
      setValues(j.customFields ?? values);
      setStored(j.customFields ?? values);
      setSaved(true);
      router.refresh();
    } finally { setBusy(false); }
  }

  // One card per section, named as the firm named it. The values are one bag, so any card's Save
  // keeps everything on the page (a field changed in another section is not lost).
  return (
    <div className="space-y-4">
      {groupBySection(shownFields(shown, values)).map((g, i) => (
        <div key={g.title} className="border rounded-lg bg-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="font-semibold text-sm flex items-center gap-2"><SlidersHorizontal className="size-4 text-brand-cyan" /> {g.title}</div>
            <button onClick={save} disabled={busy} className="btn-primary text-xs inline-flex items-center gap-1">
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save
            </button>
          </div>
          {i === 0 && err && <div className="text-xs text-destructive bg-destructive/10 border border-destructive/25 rounded-md px-3 py-2">{err}</div>}
          {i === 0 && saved && <div className="text-xs text-emerald-700 bg-emerald-50 rounded-md px-3 py-1.5">✓ Saved</div>}
          <CustomFieldInputs
            defs={g.defs}
            values={values}
            onChange={(next) => { setValues(next); setSaved(false); }}
          />
        </div>
      ))}
    </div>
  );
}
