"use client";

/**
 * Aina firm-admin screen to define custom fields for leads / clients. Fields
 * defined here appear on the matching detail pages (CustomFieldsCard), each under
 * the section the firm put it in (blank = "Custom fields").
 */

import { useCanDelete } from "@/components/common/CanDelete";
import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Pencil, Plus, Trash2, SlidersHorizontal, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Field } from "@/components/ui/Field";
import { MultiSelectField } from "@/components/ui/MultiSelectField";
import { SelectField } from "@/components/ui/SelectField";
import { FIELD_TYPES, CHOICE_TYPES, CURRENCIES, DEFAULT_SECTION, groupBySection } from "@/components/common/CustomFieldInputs";
import { activeRule, controllerAnswers, controllerChoices, ruleText, showWhenProblem, type ShowWhen } from "@/lib/custom-fields/visibility";

type Def = { id: string; key: string; label: string; type: string; options: string[] | null; required: boolean; section: string | null; showInHeader?: boolean; allowGlobalSearch?: boolean; showWhen?: ShowWhen | null };
const typeLabel = (t: string) => FIELD_TYPES.find((x) => x.value === t)?.label ?? t;

const NEW_SECTION = "__new__";
const NO_SECTION = "";

/** Pick the section a field sits under: none (default), one already in use, or a new name. */
function SectionPicker({
  sections, value, onChange,
}: { sections: string[]; value: string; onChange: (v: string) => void }) {
  const known = sections.includes(value);
  const [adding, setAdding] = useState(!!value && !known);
  return (
    <div className="space-y-2">
      <SelectField
        value={adding ? NEW_SECTION : value}
        onChange={(e) => {
          if (e.target.value === NEW_SECTION) { setAdding(true); onChange(""); } else { setAdding(false); onChange(e.target.value); }
        }}
        className="w-full"
      >
        <option value={NO_SECTION}>{DEFAULT_SECTION} (no section)</option>
        {sections.map((s) => <option key={s} value={s}>{s}</option>)}
        <option value={NEW_SECTION}>+ New section…</option>
      </SelectField>
      {adding && (
        <input value={value} onChange={(e) => onChange(e.target.value)} maxLength={60} placeholder="New section name (e.g. Investment preferences)" className="input-base text-sm w-full" autoFocus />
      )}
    </div>
  );
}

/** "Show only when": another field with a fixed list of answers, then the answers. Null = always shown. */
function ShowWhenPicker({
  defs, selfKey, value, onChange,
}: { defs: Def[]; selfKey: string | null; value: ShowWhen | null; onChange: (v: ShowWhen | null) => void }) {
  const choices = controllerChoices(defs, selfKey);
  const controller = choices.find((d) => d.key === value?.field);
  if (choices.length === 0) return null;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:col-span-2">
      <Field label="Show only when">
        {(id) => (
          <SelectField id={id} value={value?.field ?? ""} onChange={(e) => onChange(e.target.value ? { field: e.target.value, in: [] } : null)} className="w-full">
            <option value="">Always</option>
            {choices.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
          </SelectField>
        )}
      </Field>
      {value && controller && (
        <Field label="Is">
          {(id) => (
            <MultiSelectField
              id={id}
              values={value.in}
              onChange={(next) => onChange({ field: value.field, in: next })}
              options={controllerAnswers(controller)}
              searchable={controllerAnswers(controller).length > 8}
            />
          )}
        </Field>
      )}
    </div>
  );
}

export function CustomFieldsManager() {
  const canDelete = useCanDelete();
  const [entity, setEntity] = useState<"lead" | "investor">("lead");
  const [defs, setDefs] = useState<Def[] | null>(null);
  const [label, setLabel] = useState("");
  const [type, setType] = useState("text");
  const [options, setOptions] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [required, setRequired] = useState(false);
  const [section, setSection] = useState("");
  const [showInHeader, setShowInHeader] = useState(false);
  const [allowSearch, setAllowSearch] = useState(false);
  const [showWhen, setShowWhen] = useState<ShowWhen | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // The field being edited (type and key stay as created: stored values hang on them).
  const [editing, setEditing] = useState<string | null>(null);
  const [eLabel, setELabel] = useState("");
  const [eOptions, setEOptions] = useState("");
  const [eCurrency, setECurrency] = useState("INR");
  const [eRequired, setERequired] = useState(false);
  const [eShowInHeader, setEShowInHeader] = useState(false);
  const [eAllowSearch, setEAllowSearch] = useState(false);
  const [eSection, setESection] = useState("");
  const [eShowWhen, setEShowWhen] = useState<ShowWhen | null>(null);
  const [eType, setEType] = useState("text");
  const [eErr, setEErr] = useState<string | null>(null);

  // A section being renamed.
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameTo, setRenameTo] = useState("");

  async function load() {
    setDefs(null);
    const j = await fetch(`/api/settings/custom-fields?entity=${entity}`).then((r) => r.json()).catch(() => ({}));
    setDefs(Array.isArray(j.fields) ? j.fields : []);
  }
  useEffect(() => { setShowWhen(null); setEditing(null); setRenaming(null); load(); }, [entity]); // eslint-disable-line react-hooks/exhaustive-deps

  const sections = useMemo(
    () => Array.from(new Set((defs ?? []).map((d) => d.section?.trim()).filter((s): s is string => !!s))),
    [defs],
  );

  async function add() {
    const problem = showWhen && showWhenProblem(showWhen, null, defs ?? []);
    if (problem) { setErr(problem); return; }
    setBusy(true); setErr(null);
    try {
      const body: any = { entity, label, type, required, section: section.trim() || null, showInHeader: entity === "investor" && showInHeader, allowGlobalSearch: allowSearch, showWhen };
      if (CHOICE_TYPES.includes(type)) body.options = options.split(",").map((s) => s.trim()).filter(Boolean);
      if (type === "currency") body.options = [currency];
      const res = await fetch("/api/settings/custom-fields", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(j.error ?? "Couldn't add."); return; }
      setLabel(""); setOptions(""); setType("text"); setCurrency("INR"); setRequired(false); setShowInHeader(false); setAllowSearch(false); setShowWhen(null);
      await load();
    } finally { setBusy(false); }
  }

  async function remove(id: string) {
    await fetch(`/api/settings/custom-fields/${id}`, { method: "DELETE" }).catch(() => {});
    await load();
  }

  function startEdit(d: Def) {
    setEditing(d.id); setEErr(null); setEType(d.type);
    setELabel(d.label);
    setEOptions(CHOICE_TYPES.includes(d.type) ? (d.options ?? []).join(", ") : "");
    setECurrency(d.type === "currency" ? d.options?.[0] ?? "INR" : "INR");
    setERequired(d.required);
    setEShowInHeader(!!d.showInHeader);
    setEAllowSearch(!!d.allowGlobalSearch);
    setESection(d.section ?? "");
    // A rule whose field or answers are gone no longer applies: the editor opens on Always.
    const rule = activeRule(d, defs ?? []);
    setEShowWhen(rule && { field: rule.controller.key, in: rule.in });
  }

  async function saveEdit(d: Def) {
    const problem = eShowWhen && showWhenProblem(eShowWhen, d.key, defs ?? []);
    if (problem) { setEErr(problem); return; }
    setBusy(true); setEErr(null);
    try {
      const body: any = { label: eLabel.trim(), required: eRequired, section: eSection.trim() || null, allowGlobalSearch: eAllowSearch, showWhen: eShowWhen };
      if (entity === "investor") body.showInHeader = eShowInHeader;
      if (CHOICE_TYPES.includes(d.type)) {
        body.options = eOptions.split(",").map((s) => s.trim()).filter(Boolean);
        if (!body.options.length) { setEErr("This field type needs at least one option."); return; }
      }
      if (d.type === "currency") body.options = [eCurrency];
      if ((d.type === "text" || d.type === "family") && eType !== d.type) body.type = eType;
      if (!body.label) { setEErr("The field needs a label."); return; }
      const res = await fetch(`/api/settings/custom-fields/${d.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setEErr(j.error ?? "Couldn't save."); return; }
      setEditing(null);
      await load();
    } finally { setBusy(false); }
  }

  async function renameSection(from: string) {
    setBusy(true);
    try {
      await fetch("/api/settings/custom-fields", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ entity, from, to: renameTo.trim() }) });
      setRenaming(null);
      await load();
    } finally { setBusy(false); }
  }

  const groups = defs ? groupBySection(defs) : [];

  return (
    <div className="border rounded-lg bg-card p-6 space-y-5">
      <div className="flex items-center gap-2">
        <SlidersHorizontal className="size-5 text-brand-cyan" />
        <div>
          <h2 className="font-semibold">Custom fields</h2>
        </div>
      </div>

      <div className="flex gap-1 text-sm">
        {(["lead", "investor"] as const).map((e) => (
          <button key={e} onClick={() => setEntity(e)}
            className={`px-3 py-1.5 rounded-md border ${entity === e ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-accent"}`}>
            {e === "lead" ? "Leads" : "Clients"}
          </button>
        ))}
      </div>

      {/* Existing fields, under their sections */}
      {defs === null ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground py-4"><Loader2 className="size-4 animate-spin" /> Loading…</div>
      ) : defs.length === 0 ? (
        <div className="text-xs text-muted-foreground bg-muted/40 rounded-md p-3">No custom fields yet for {entity === "lead" ? "leads" : "clients"}. Add one below.</div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <div key={g.title}>
              <div className="mb-1.5 flex items-center gap-2">
                {renaming === g.title ? (
                  <>
                    <input value={renameTo} onChange={(e) => setRenameTo(e.target.value)} maxLength={60} className="input-base text-sm" autoFocus
                      placeholder="Section name (blank = Custom fields)" />
                    <button onClick={() => renameSection(g.title)} disabled={busy} className="text-emerald-600 p-1" title="Save name"><Check className="size-4" /></button>
                    <button onClick={() => setRenaming(null)} className="text-muted-foreground p-1" title="Cancel"><X className="size-4" /></button>
                  </>
                ) : (
                  <>
                    <div className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{g.title}</div>
                    {g.title !== DEFAULT_SECTION && (
                      <button onClick={() => { setRenaming(g.title); setRenameTo(g.title); }} className="text-muted-foreground hover:text-foreground p-1" title="Rename section">
                        <Pencil className="size-3.5" />
                      </button>
                    )}
                  </>
                )}
              </div>
              <div className="border rounded-md divide-y">
                {g.defs.map((d) => editing === d.id ? (
                  <div key={d.id} className="space-y-3 p-3 text-sm bg-muted/20">
                    {eErr && <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-3 py-2">{eErr}</div>}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input value={eLabel} onChange={(e) => setELabel(e.target.value)} placeholder="Field label" className="input-base text-sm" />
                      <div className="flex items-center text-xs text-muted-foreground">
                        {d.type === "text" || d.type === "family" ? (
                          <SelectField value={eType} onChange={(e) => setEType(e.target.value)} className="mr-2" aria-label="Field type">
                            <option value="text">Text</option>
                            <option value="family">Family (lookup)</option>
                          </SelectField>
                        ) : (
                          <>{typeLabel(d.type)} ·</>
                        )}
                        <span className="font-mono ml-1">{d.key}</span>
                        {d.type !== "text" && d.type !== "family" && <span className="ml-2">(type can't change)</span>}
                      </div>
                      {CHOICE_TYPES.includes(d.type) && (
                        <input value={eOptions} onChange={(e) => setEOptions(e.target.value)} placeholder="Options, comma-separated" className="input-base text-sm sm:col-span-2" />
                      )}
                      {d.type === "currency" && (
                        <SelectField value={eCurrency} onChange={(e) => setECurrency(e.target.value)} className="w-full sm:col-span-2">
                          {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
                        </SelectField>
                      )}
                      <div className="sm:col-span-2"><SectionPicker sections={sections} value={eSection} onChange={setESection} /></div>
                      <ShowWhenPicker defs={defs} selfKey={d.key} value={eShowWhen} onChange={setEShowWhen} />
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={eRequired} onChange={(e) => setERequired(e.target.checked)} className="size-4 rounded" /> Required
                      </label>
                      {entity === "investor" && (
                        <label className="flex items-center gap-2 text-sm">
                          <input type="checkbox" checked={eShowInHeader} onChange={(e) => setEShowInHeader(e.target.checked)} className="size-4 rounded" /> Show in Header
                        </label>
                      )}
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={eAllowSearch} onChange={(e) => setEAllowSearch(e.target.checked)} className="size-4 rounded" /> Allow Global Search
                      </label>
                    </div>
                    <div className="flex gap-2">
                      <button onClick={() => saveEdit(d)} disabled={busy || !eLabel.trim()} className="btn-primary text-xs inline-flex items-center gap-1">
                        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Save
                      </button>
                      <button onClick={() => setEditing(null)} className="text-xs rounded-md border px-3 py-1.5 hover:bg-accent">Cancel</button>
                    </div>
                  </div>
                ) : (
                  <div key={d.id} className="flex items-center gap-3 p-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{d.label}{d.required && <span className="text-rose-500"> *</span>}</div>
                      <div className="text-2xs text-muted-foreground">
                        {typeLabel(d.type)}
                        {d.type === "currency" && d.options?.[0] ? ` · ${d.options[0]}` : ""}
                        {CHOICE_TYPES.includes(d.type) && d.options?.length ? ` · ${d.options.join(", ")}` : ""}
                        {" · "}<span className="font-mono">{d.key}</span>
                        {d.showInHeader && " · Shown in header"}
                        {d.allowGlobalSearch && " · In global search"}
                      </div>
                      {ruleText(d, defs) && <Badge raw className="mt-1 whitespace-normal">{ruleText(d, defs)}</Badge>}
                    </div>
                    <button onClick={() => startEdit(d)} className="text-muted-foreground hover:text-foreground p-1" title="Edit field"><Pencil className="size-4" /></button>
                    {canDelete && <button onClick={() => remove(d.id)} className="text-muted-foreground hover:text-rose-600 p-1" title="Delete field"><Trash2 className="size-4" /></button>}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add new */}
      <div className="border-t pt-4 space-y-3">
        <div className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Add a field</div>
        {err && <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-3 py-2">{err}</div>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Field label (e.g. Preferred AMC)" className="input-base text-sm" />
          <SelectField value={type} onChange={(e) => setType(e.target.value)} className="w-full">
            {FIELD_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </SelectField>
          {CHOICE_TYPES.includes(type) && (
            <input value={options} onChange={(e) => setOptions(e.target.value)} placeholder="Options, comma-separated (e.g. HDFC, ICICI, Axis)" className="input-base text-sm sm:col-span-2" />
          )}
          {type === "currency" && (
            <SelectField value={currency} onChange={(e) => setCurrency(e.target.value)} className="w-full sm:col-span-2">
              {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
            </SelectField>
          )}
          <div className="sm:col-span-2">
            <div className="mb-1 text-xs text-muted-foreground">Section on the {entity === "lead" ? "lead" : "client"}'s page</div>
            <SectionPicker sections={sections} value={section} onChange={setSection} />
          </div>
          {defs && <ShowWhenPicker defs={defs} selfKey={null} value={showWhen} onChange={setShowWhen} />}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} className="size-4 rounded" /> Required
          </label>
          {entity === "investor" && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={showInHeader} onChange={(e) => setShowInHeader(e.target.checked)} className="size-4 rounded" /> Show in Header
            </label>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={allowSearch} onChange={(e) => setAllowSearch(e.target.checked)} className="size-4 rounded" /> Allow Global Search
          </label>
        </div>
        <button onClick={add} disabled={busy || !label.trim()} className="btn-primary text-xs inline-flex items-center gap-1">
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Add field
        </button>
      </div>
    </div>
  );
}
