"use client";

/**
 * Reusable multi-nominee editor — used by the add-client form and the client
 * editor. Each nominee captures name, mobile, PAN, DOB, relation and an
 * (optional) PAN document. The PAN file is uploaded immediately to storage and
 * its key is held on the nominee; the create/update API then registers it as a
 * client document so it appears in the client's Documents tab.
 */

import { FileDrop } from "@/components/ui/FileDrop";
import { useState } from "react";
import { Plus, Trash2, Upload, FileText, Loader2 } from "lucide-react";
import type { Nominee } from "@/lib/investors/nominee";
import { DateField } from "@/components/ui/DateField";
import { SelectField } from "@/components/ui/SelectField";
import { NOMINEE_RELATIONS, withCurrent } from "@/lib/investors/client-types";
import { useFirmFlag } from "@/components/common/FirmFlags";
import { NOMINEE_FOUR_ID_TYPES_FLAG, NOMINEE_IDENTITY_FLAG, nomineeIdTypes, nomineeWords } from "@/lib/investors/nominee-identity";
import { PhoneField } from "@/components/ui/PhoneField";

export function NomineesField({
  value,
  onChange,
}: {
  value: Nominee[];
  onChange: (n: Nominee[]) => void;
}) {
  const [uploading, setUploading] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // A firm on the Identity Number layout: one number, one document, no Aadhaar.
  const identity = useFirmFlag(NOMINEE_IDENTITY_FLAG);
  const words = nomineeWords(identity);
  const idTypes = nomineeIdTypes(useFirmFlag(NOMINEE_FOUR_ID_TYPES_FLAG));

  function update(i: number, patch: Partial<Nominee>) {
    onChange(value.map((n, idx) => (idx === i ? { ...n, ...patch } : n)));
  }
  function add() {
    onChange([...value, { name: "" }]);
  }
  function remove(i: number) {
    onChange(value.filter((_, idx) => idx !== i));
  }

  async function uploadDoc(i: number, file: File, which: "pan" | "aadhaar") {
    setErr(null);
    setUploading(`${which}:${i}`);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", "kyc");
      fd.append("docType", which === "pan" ? "nominee-pan" : "nominee-aadhaar");
      const res = await fetch("/api/compliance/upload", { method: "POST", body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(j.error ?? "Upload failed");
        return;
      }
      const meta = { key: j.key, name: file.name, mime: j.contentType ?? file.type, size: j.sizeBytes ?? file.size };
      update(
        i,
        which === "pan"
          ? { panDocKey: meta.key, panDocName: meta.name, panDocMime: meta.mime, panDocSize: meta.size }
          : { aadhaarDocKey: meta.key, aadhaarDocName: meta.name, aadhaarDocMime: meta.mime, aadhaarDocSize: meta.size },
      );
    } catch (e: any) {
      setErr(e?.message ?? "Upload failed");
    } finally {
      setUploading(null);
    }
  }

  return (
    <div className="space-y-3">
      {value.length === 0 && (
        <p className="text-xs text-muted-foreground">
          No nominees added yet. Add one or more nominees for this client.
        </p>
      )}

      {value.map((n, i) => (
        <div key={i} className="rounded-lg border border-border p-3 space-y-2.5 bg-background/40">
          <div className="flex items-center justify-between">
            <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              Nominee {i + 1}
            </span>
            <button
              type="button"
              onClick={() => remove(i)}
              className="text-rose-600 hover:text-rose-700 p-1"
              aria-label="Remove nominee"
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Inp label="Name" value={n.name ?? ""} onChange={(v) => update(i, { name: v })} />
            <Inp
              type="tel"
              label="Mobile no"
              value={n.mobile ?? ""}
              onChange={(v) => update(i, { mobile: v })}
              placeholder="+919XXXXXXXXX"
            />
            {identity && (
              <label className="block">
                <div className="text-xs font-medium mb-1">Identity Type</div>
                <SelectField value={n.idType ?? ""} onChange={(e) => update(i, { idType: e.target.value as Nominee["idType"] })} className="w-full" placeholder="Select">
                  <option value="">Select</option>
                  {withCurrent(idTypes, n.idType).map((t) => <option key={t} value={t}>{t}</option>)}
                </SelectField>
              </label>
            )}
            <Inp
              label={words.idLabel}
              value={n.pan ?? ""}
              onChange={(v) => update(i, { pan: v.toUpperCase() })}
              placeholder={words.idPlaceholder}
            />
            <Inp label="Date of birth" type="date" value={n.dob ?? ""} onChange={(v) => update(i, { dob: v })} />
            <label className="block">
              <div className="text-xs font-medium mb-1">Relation with client</div>
              <SelectField value={n.relation ?? ""} onChange={(e) => update(i, { relation: e.target.value })} className="w-full" placeholder="Select">
                <option value="">Select</option>
                {withCurrent(NOMINEE_RELATIONS, n.relation).map((r) => <option key={r} value={r}>{r}</option>)}
              </SelectField>
            </label>

            <DocUpload
              label={words.docLabel}
              button={words.docButton}
              name={n.panDocKey ? n.panDocName ?? "Uploaded" : null}
              uploading={uploading === `pan:${i}`}
              onFile={(f) => void uploadDoc(i, f, "pan")}
              onRemove={() => update(i, { panDocKey: undefined, panDocName: undefined, panDocMime: undefined, panDocSize: undefined })}
            />

            {!identity && (
              <>
                <Inp
                  label="Aadhaar no"
                  value={n.aadhaarLast4 ?? ""}
                  onChange={(v) => update(i, { aadhaarLast4: v.replace(/\D/g, "").slice(0, 4) })}
                  placeholder="last 4 digits only"
                />
                <DocUpload
                  label="Aadhaar document"
                  button="Upload Aadhaar"
                  name={n.aadhaarDocKey ? n.aadhaarDocName ?? "Uploaded" : null}
                  uploading={uploading === `aadhaar:${i}`}
                  onFile={(f) => void uploadDoc(i, f, "aadhaar")}
                  onRemove={() =>
                    update(i, { aadhaarDocKey: undefined, aadhaarDocName: undefined, aadhaarDocMime: undefined, aadhaarDocSize: undefined })
                  }
                />
              </>
            )}
          </div>
        </div>
      ))}

      {err && <p className="text-xs text-rose-600">{err}</p>}

      <button
        type="button"
        onClick={add}
        className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-secondary"
      >
        <Plus className="size-3.5" /> Add nominee
      </button>
    </div>
  );
}

function DocUpload({
  label,
  button,
  name,
  uploading,
  onFile,
  onRemove,
}: {
  label: string;
  button: string;
  /** The uploaded file's name, or null when none. */
  name: string | null;
  uploading: boolean;
  onFile: (f: File) => void;
  onRemove: () => void;
}) {
  return (
    <label className="block">
      <div className="text-xs font-medium mb-1">{label}</div>
      {name ? (
        <div className="flex items-center gap-2 text-xs h-[34px]">
          <FileText className="size-3.5 text-emerald-600 shrink-0" />
          <span className="truncate max-w-[150px]" title={name}>
            {name}
          </span>
          <button type="button" onClick={onRemove} className="text-rose-600 underline shrink-0">
            remove
          </button>
        </div>
      ) : (
        <FileDrop className="inline-block"><label className="inline-flex items-center gap-1.5 cursor-pointer rounded-md border px-2.5 py-1.5 text-xs hover:bg-secondary h-[34px]">
          {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
          {uploading ? "Uploading…" : button}
          <input
            type="file"
            accept="image/*,application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onFile(f);
              e.target.value = "";
            }}
          />
        </label></FileDrop>
      )}
    </label>
  );
}

function Inp({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <div className="text-xs font-medium mb-1">{label}</div>
      {type === "date" ? (
        <DateField value={value} onChange={(e) => onChange(e.target.value)} max={new Date().toISOString().slice(0, 10)} />
      ) : type === "tel" ? (
        <PhoneField value={value} onChange={onChange} />
      ) : (
        <input
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full border rounded-md px-2.5 py-1.5 text-sm bg-background"
        />
      )}
    </label>
  );
}
