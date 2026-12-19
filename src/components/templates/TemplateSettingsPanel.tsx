"use client";

/**
 * The editor's Settings tab for a template (the Zoho-style editor, 2026-12-19):
 * the message type, language, a note for the team, attachments, and — folded
 * away — the merge-field formats. One panel for New and Edit, so the two
 * screens never drift.
 */

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Loader2, Paperclip, Plus, Trash2, Upload } from "lucide-react";
import { FileDrop } from "@/components/ui/FileDrop";
import { SelectField } from "@/components/ui/SelectField";

export type TemplateCategory = "transactional" | "utility" | "marketing" | "authentication";

export const TEMPLATE_CATEGORIES: { value: TemplateCategory; label: string; help: string }[] = [
  { value: "transactional", label: "Transactional", help: "Confirmations, statements, order and SIP updates" },
  { value: "utility", label: "Service / reminder", help: "Reminders, status updates, document requests" },
  { value: "marketing", label: "Marketing", help: "Newsletters and offers — sent only with marketing consent" },
  { value: "authentication", label: "Authentication", help: "OTP and verification codes" },
];

export const TEMPLATE_LOCALES = [
  { value: "en-IN", label: "English (India)" },
  { value: "hi-IN", label: "Hindi" },
  { value: "gu-IN", label: "Gujarati" },
  { value: "mr-IN", label: "Marathi" },
];

export type TemplateAudience = "client" | "lead" | "team";
export const TEMPLATE_AUDIENCES: { value: TemplateAudience; label: string }[] = [
  { value: "client", label: "Clients" },
  { value: "lead", label: "Leads" },
  { value: "team", label: "Your team" },
];

export type VarType = "string" | "number" | "currency" | "date" | "boolean" | "url";
export interface DeclaredVar {
  key: string;
  type: VarType;
  source?: string;
  required?: boolean;
  fallback?: unknown;
  format?: string;
}

/** Guess how a merge field should be formatted from its name. */
export function guessVarType(key: string): VarType {
  const k = key.toLowerCase();
  if (/amount|balance|value|aum|price|premium/.test(k)) return "currency";
  if (/date|expiry|_at$|time|dob|birthday/.test(k)) return "date";
  if (/url|link|href|website/.test(k)) return "url";
  if (/count|number|units|_no$/.test(k)) return "number";
  if (/^is_|\.is_|has_|active/.test(k)) return "boolean";
  return "string";
}

/** Every `{{token}}` in a text, once each, in order. */
export function tokensIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of (text ?? "").matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)) out.add(m[1]);
  return [...out];
}

/** Keep the declared list in step with the tokens used: new ones guessed, removed ones dropped. */
export function syncDeclared(prev: DeclaredVar[], keys: string[]): DeclaredVar[] {
  return keys.map((key) => prev.find((v) => v.key === key) ?? { key, type: guessVarType(key), source: key, required: true });
}

const MAX_ATTACH_BYTES = 25 * 1024 * 1024; // what the email providers accept

async function uploadFile(file: File): Promise<{ url: string; name: string }> {
  const presignRes = await fetch("/api/content-library/upload-url", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ filename: file.name, contentType: file.type || "application/octet-stream" }),
  });
  const presign = await presignRes.json().catch(() => ({}));
  if (!presignRes.ok || !presign?.url) throw new Error(presign?.error ?? "Could not start the upload. Please try again.");
  const put = await fetch(presign.url, { method: "PUT", headers: { "content-type": file.type || "application/octet-stream" }, body: file });
  if (!put.ok) throw new Error(`Upload failed (HTTP ${put.status})`);
  return { url: presign.publicUrl as string, name: file.name };
}

export interface TemplateSettingsPanelProps {
  category: TemplateCategory;
  onCategory: (c: TemplateCategory) => void;
  /** Why the type cannot change (an approved template), or nothing. */
  categoryLockedReason?: string;
  locale: string;
  onLocale?: (l: string) => void;
  description?: string;
  onDescription?: (d: string) => void;
  attachments?: Array<{ name: string; url: string }>;
  onAttachments?: (a: Array<{ name: string; url: string }>) => void;
  variables: DeclaredVar[];
  onVariables: (v: DeclaredVar[]) => void;
  folder?: string;
  onFolder?: (f: string) => void;
  audience?: TemplateAudience | null;
  onAudience?: (a: TemplateAudience | null) => void;
  /** The internal key — shown only when it can still be changed (a new template). */
  templateKey?: string;
  onTemplateKey?: (k: string) => void;
  disabled?: boolean;
}

export function TemplateSettingsPanel(p: TemplateSettingsPanelProps) {
  const catHelp = TEMPLATE_CATEGORIES.find((c) => c.value === p.category)?.help;
  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <label htmlFor="tpl-category" className="text-xs font-medium text-foreground">Message type</label>
        <SelectField
          id="tpl-category"
          value={p.category}
          onChange={(e) => p.onCategory(e.target.value as TemplateCategory)}
          disabled={p.disabled || !!p.categoryLockedReason}
          className="w-full"
        >
          {TEMPLATE_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </SelectField>
        <p className="text-xs text-muted-foreground">{p.categoryLockedReason ?? catHelp}</p>
      </div>

      <div className="space-y-1">
        <label htmlFor="tpl-locale" className="text-xs font-medium text-foreground">Language</label>
        <SelectField
          id="tpl-locale"
          value={p.locale}
          onChange={(e) => p.onLocale?.(e.target.value)}
          disabled={p.disabled || !p.onLocale}
          className="w-full"
        >
          {TEMPLATE_LOCALES.map((l) => (
            <option key={l.value} value={l.value}>{l.label}</option>
          ))}
        </SelectField>
      </div>

      {p.onAudience && (
        <div className="space-y-1">
          <label htmlFor="tpl-audience" className="text-xs font-medium text-foreground">Written for</label>
          <SelectField
            id="tpl-audience"
            value={p.audience ?? ""}
            onChange={(e) => p.onAudience?.((e.target.value || null) as TemplateAudience | null)}
            disabled={p.disabled}
            className="w-full"
          >
            <option value="">Not set</option>
            {TEMPLATE_AUDIENCES.map((a) => (
              <option key={a.value} value={a.value}>{a.label}</option>
            ))}
          </SelectField>
        </div>
      )}

      {p.onFolder && <FolderField value={p.folder ?? ""} onChange={p.onFolder} disabled={p.disabled} />}

      {p.onDescription && (
        <div className="space-y-1">
          <label htmlFor="tpl-desc" className="text-xs font-medium text-foreground">Note for your team</label>
          <textarea
            id="tpl-desc"
            rows={2}
            value={p.description ?? ""}
            onChange={(e) => p.onDescription?.(e.target.value)}
            disabled={p.disabled}
            placeholder="When to use this template"
            className="input-base w-full text-sm"
          />
        </div>
      )}

      {p.onAttachments && (
        <Attachments value={p.attachments ?? []} onChange={p.onAttachments} disabled={p.disabled} />
      )}

      <details className="group rounded-lg border border-border">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2.5 text-xs font-medium text-muted-foreground">
          Advanced
          <ChevronDown className="ml-auto size-3.5 transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-4 border-t border-border p-3">
          {p.onTemplateKey && (
            <div className="space-y-1">
              <label htmlFor="tpl-key" className="text-xs font-medium text-foreground">Template key</label>
              <input
                id="tpl-key"
                value={p.templateKey ?? ""}
                onChange={(e) => p.onTemplateKey?.(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"))}
                className="input-base w-full font-mono text-xs"
              />
              <p className="text-xs text-muted-foreground">Made from the name. Workflows use it to find the template.</p>
            </div>
          )}
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-foreground">Merge field formats</div>
            {p.variables.length === 0 ? (
              <p className="text-xs text-muted-foreground">No merge fields in this email yet.</p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border">
                {p.variables.map((v, i) => (
                  <li key={v.key} className="flex items-center gap-2 px-2 py-1.5">
                    <span className="min-w-0 flex-1 truncate font-mono text-xs" title={v.key}>{v.key}</span>
                    <SelectField
                      aria-label={`Format of ${v.key}`}
                      value={v.type}
                      size="sm"
                      disabled={p.disabled}
                      onChange={(e) => p.onVariables(p.variables.map((x, ix) => (ix === i ? { ...x, type: e.target.value as VarType } : x)))}
                    >
                      <option value="string">Text</option>
                      <option value="number">Number</option>
                      <option value="currency">₹ Amount</option>
                      <option value="date">Date</option>
                      <option value="boolean">Yes / No</option>
                      <option value="url">Link</option>
                    </SelectField>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}

/** A folder name, with the firm's existing folders offered as you type. */
function FolderField({ value, onChange, disabled }: { value: string; onChange: (f: string) => void; disabled?: boolean }) {
  const listId = useId();
  const [folders, setFolders] = useState<string[]>([]);
  useEffect(() => {
    fetch("/api/templates")
      .then((r) => r.json())
      .then((j) => {
        const set = new Set<string>();
        for (const t of j?.templates ?? []) if (t.folder) set.add(t.folder);
        setFolders([...set].sort((a, b) => a.localeCompare(b)));
      })
      .catch(() => {});
  }, []);
  return (
    <div className="space-y-1">
      <label htmlFor={`${listId}-folder`} className="text-xs font-medium text-foreground">Folder</label>
      <input
        id={`${listId}-folder`}
        list={listId}
        value={value}
        maxLength={60}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        placeholder="e.g. Birthdays, SIP, Newsletters"
        className="input-base w-full text-sm"
      />
      <datalist id={listId}>
        {folders.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
    </div>
  );
}

function Attachments({
  value,
  onChange,
  disabled,
}: {
  value: Array<{ name: string; url: string }>;
  onChange: (a: Array<{ name: string; url: string }>) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onPicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_ATTACH_BYTES) {
      setErr("That file is over 25 MB — too large for an email.");
      return;
    }
    setErr(null);
    setBusy(true);
    try {
      const up = await uploadFile(file);
      onChange([...value, up]);
    } catch (x: any) {
      setErr(x?.message ?? "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <FileDrop className="space-y-1.5">
      <div className="flex items-center gap-2">
        <Paperclip className="size-3.5 text-muted-foreground" />
        <span className="text-xs font-medium text-foreground">Attachments</span>
        <span className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={disabled || busy}
            className="btn-ghost text-xs"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />} Upload
          </button>
          <button
            type="button"
            onClick={() => onChange([...value, { name: "", url: "" }])}
            disabled={disabled}
            className="btn-ghost text-xs"
          >
            <Plus className="size-3.5" /> Link
          </button>
        </span>
      </div>
      <input ref={inputRef} type="file" className="hidden" onChange={onPicked} aria-label="Upload an attachment" />
      {value.length === 0 ? (
        <p className="rounded-md bg-secondary/60 px-3 py-2.5 text-xs text-muted-foreground">
          Drop a factsheet or form here — it goes with every email. Up to 25 MB.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {value.map((a, i) => (
            <li key={i} className="space-y-1 rounded-md border border-border p-2">
              <div className="flex items-center gap-1.5">
                <input
                  aria-label="Attachment name"
                  value={a.name}
                  onChange={(e) => onChange(value.map((x, ix) => (ix === i ? { ...x, name: e.target.value } : x)))}
                  placeholder="File name"
                  disabled={disabled}
                  className="input-base min-w-0 flex-1 text-xs"
                />
                <button
                  type="button"
                  onClick={() => onChange(value.filter((_, ix) => ix !== i))}
                  disabled={disabled}
                  className="btn-icon text-muted-foreground hover:text-destructive"
                  title="Remove"
                  aria-label="Remove attachment"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
              <input
                aria-label="Attachment address"
                value={a.url}
                onChange={(e) => onChange(value.map((x, ix) => (ix === i ? { ...x, url: e.target.value } : x)))}
                placeholder="https://…"
                disabled={disabled}
                className="input-base w-full font-mono text-xs"
              />
            </li>
          ))}
        </ul>
      )}
      {err && <p className="text-xs text-destructive">{err}</p>}
    </FileDrop>
  );
}
