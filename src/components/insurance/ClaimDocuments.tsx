"use client";

/**
 * Read-only-ish claim document checklist + manager for a single insurance claim.
 * Renders an expected-document checklist (✓ present / ✗ missing), the current
 * documents list, and an "add document" row (name + docType + URL paste).
 * Add/remove of a link PATCHes the full `documents` array back to the claim API;
 * with `uploads` on, files are stored and removed by the claim's files route.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Circle, ExternalLink, Download, Loader2, Plus, Trash2, Paperclip, Upload } from "lucide-react";
import { useCanDelete } from "@/components/common/CanDelete";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { FileDrop } from "@/components/ui/FileDrop";
import { SelectField } from "@/components/ui/SelectField";
import { useToast } from "@/components/ui/Toast";
import { formatDate } from "@/lib/format";
import { checklistFor, DOC_LABEL } from "@/lib/insurance/claim-checklist";
import { POLICY_FILE_ACCEPT } from "@/lib/insurance/policy-care/core";
import type { ZohoPolicyFile } from "@/lib/insurance/policy-care/zoho-files";
import { messageOf, send } from "./commission/api";

type ClaimDoc = { name: string; docType?: string; url?: string; uploadedAt?: string; fileId?: string; size?: number };
const MAX = 25 * 1024 * 1024;

/** The expected documents follow the policy's product, then the claim mode and
 *  type (lib/insurance/claim-checklist.ts — the Claims Control Centre reads the
 *  same list). Each entry's `key` is the stored `docType`. */
export function ClaimDocuments({
  claimId,
  initialDocuments,
  claimType,
  policyType,
  claimMode,
  zoho = [],
  linksOnly = false,
  uploads = false,
  canWrite = true,
}: {
  claimId: string;
  initialDocuments: ClaimDoc[];
  claimType?: string;
  policyType?: string;
  claimMode?: string;
  /** Kept with the client, copied from this claim's Zoho record. */
  zoho?: ZohoPolicyFile[];
  /** The claim process ticks the papers itself, so this lists only the files. */
  linksOnly?: boolean;
  /** Files can be stored on the claim (insuranceClaimProcess). */
  uploads?: boolean;
  canWrite?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [docs, setDocs] = useState<ClaimDoc[]>(initialDocuments ?? []);
  const [name, setName] = useState("");
  const [docType, setDocType] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState(!uploads);
  const mayDelete = useCanDelete();
  const input = useRef<HTMLInputElement>(null);
  const files = `/api/insurance-claims/${claimId}/files`;
  useEffect(() => setDocs(initialDocuments ?? []), [initialDocuments]);

  async function upload(list: FileList | null) {
    const picked = Array.from(list ?? []);
    if (!picked.length) return;
    setBusy(true);
    let done = 0;
    for (const f of picked) {
      try {
        if (f.size > MAX) throw new Error("The file is larger than 25 MB.");
        const body = new FormData();
        body.set("file", f);
        if (docType) body.set("docType", docType);
        await send(files, "POST", body);
        done++;
      } catch (e) {
        toast.error(`${f.name}: ${messageOf(e)}`);
      }
    }
    if (input.current) input.current.value = "";
    setBusy(false);
    if (done) { setDocType(""); toast.success(done === 1 ? "File added." : `${done} files added.`); router.refresh(); }
  }

  const checklist = checklistFor({ claimType, policyType, claimMode });
  const present = new Set(docs.map((d) => d.docType).filter(Boolean) as string[]);

  async function persist(next: ClaimDoc[]) {
    setBusy(true);
    try {
      const res = await fetch(`/api/insurance-claims/${claimId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ documents: next }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? "Save failed");
      }
      setDocs(next);
      router.refresh();
      return true;
    } catch (e: any) {
      toast.error(e.message ?? "Could not update documents", "Save failed");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addDoc() {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.warning("Give the document a name first.");
      return;
    }
    const next: ClaimDoc[] = [
      ...docs,
      {
        name: trimmed,
        docType: docType || undefined,
        url: url.trim() || undefined,
        uploadedAt: new Date().toISOString(),
      },
    ];
    if (await persist(next)) {
      setName("");
      setDocType("");
      setUrl("");
      toast.success("Document added.");
    }
  }

  async function removeDoc(i: number) {
    const file = docs[i];
    if (file?.fileId) {
      if (!(await confirmDialog({ title: "Delete this file?", message: `${file.name} will be removed from the claim. This cannot be undone.`, confirmLabel: "Delete", tone: "danger" }))) return;
      setBusy(true);
      try {
        await send(`${files}/${file.fileId}`, "DELETE");
        toast.success("File deleted.");
        router.refresh();
      } catch (e) {
        toast.error(messageOf(e));
      } finally {
        setBusy(false);
      }
      return;
    }
    const next = docs.filter((_, idx) => idx !== i);
    if (await persist(next)) toast.success("Document removed.");
  }

  const docTypeLabel = (k?: string) =>
    checklist.find((c) => c.key === k)?.label ?? (k ? DOC_LABEL[k] ?? k.replace(/_/g, " ") : "");

  return (
    <div id="documents" className="card-surface scroll-mt-24 p-5">
      <div className="flex items-center gap-2 mb-3">
        <Paperclip className="size-4 text-muted-foreground" />
        <h2 className="section-title">Documents</h2>
        {!linksOnly && (
          <span className="text-xs text-muted-foreground ml-auto">
            {checklist.filter((i) => present.has(i.key)).length}/{checklist.length} required on file
          </span>
        )}
      </div>

      {/* Checklist */}
      {!linksOnly && <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
        {checklist.map((item) => {
          const have = present.has(item.key);
          return (
            <li
              key={item.key}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                have
                  ? "border-emerald-200 bg-emerald-50/60 text-emerald-900"
                  : "border-border/70 bg-background text-muted-foreground"
              }`}
            >
              {have ? (
                <CheckCircle2 className="size-4 text-emerald-600 shrink-0" />
              ) : (
                <Circle className="size-4 text-muted-foreground/50 shrink-0" />
              )}
              <span className={have ? "font-medium" : ""}>{item.label}</span>
            </li>
          );
        })}
      </ul>}

      {/* Current documents */}
      {docs.length + zoho.length > 0 && (
        <ul className="space-y-2 mb-4">
          {docs.map((d, i) => (
            <li
              key={i}
              className="flex items-center gap-3 rounded-lg border border-border/70 bg-background px-3 py-2 text-sm"
            >
              <Paperclip className="size-4 text-muted-foreground shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="font-medium truncate">{d.name}</div>
                {(d.docType || d.uploadedAt) && (
                  <div className="text-2xs text-muted-foreground">
                    {d.docType ? docTypeLabel(d.docType) : ""}
                    {d.docType && d.uploadedAt ? " · " : ""}
                    {d.uploadedAt ? formatDate(new Date(d.uploadedAt)) : ""}
                  </div>
                )}
              </div>
              {d.url && (
                <a
                  href={d.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-brand-cyan-deep hover:underline text-xs flex items-center gap-1 shrink-0"
                >
                  Open <ExternalLink className="size-3" />
                </a>
              )}
              {d.fileId && <DownloadButton url={`${files}/${d.fileId}`} filename={d.name} className="btn-icon" title="Download" ariaLabel={`Download ${d.name}`}><Download className="size-4" /></DownloadButton>}
              {canWrite && (!d.fileId || mayDelete) && (
                <button
                  type="button"
                  onClick={() => removeDoc(i)}
                  disabled={busy}
                  className="btn-icon shrink-0 text-muted-foreground hover:text-destructive disabled:opacity-50"
                  aria-label={`Remove ${d.name}`}
                >
                  <Trash2 className="size-4" />
                </button>
              )}
            </li>
          ))}
          {zoho.map((f) => (
            <li key={f.id} className="flex items-center gap-3 rounded-lg border border-border/70 bg-background px-3 py-2 text-sm">
              <Paperclip className="size-4 text-muted-foreground shrink-0" />
              <div className="min-w-0 flex-1 truncate font-medium" title={f.name}>{f.name}</div>
              <Badge>From Zoho</Badge>
              <DownloadButton url={`${files}/${f.id}`} filename={f.name} className="btn-icon" title="Download" ariaLabel={`Download ${f.name}`}><Download className="size-4" /></DownloadButton>
            </li>
          ))}
        </ul>
      )}

      {uploads && canWrite && (
        <FileDrop className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border bg-secondary/30 p-3">
          <SelectField aria-label="What the file is" className="w-56" value={docType} onChange={(e) => setDocType(e.target.value)}>
            <option value="">What the file is</option>
            {checklist.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            <option value="other">Other</option>
          </SelectField>
          <Button loading={busy} icon={<Upload className="size-4" aria-hidden />} onClick={() => input.current?.click()}>Upload files</Button>
          {!linking && <Button variant="ghost" onClick={() => setLinking(true)}>Add a link instead</Button>}
          <input ref={input} type="file" multiple accept={POLICY_FILE_ACCEPT} className="hidden" aria-label="Add files to this claim" disabled={busy} onChange={(e) => void upload(e.target.files)} />
        </FileDrop>
      )}

      {/* Add document */}
      {canWrite && linking && <div className="rounded-lg border border-dashed border-border bg-secondary/30 p-3">
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
          <div className="sm:col-span-4">
            <div className="text-2xs font-medium mb-1 text-muted-foreground">Name</div>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Final hospital bill"
              className="input-base"
            />
          </div>
          <div className="sm:col-span-3">
            <div className="text-2xs font-medium mb-1 text-muted-foreground">Type</div>
            <SelectField value={docType} onChange={(e) => setDocType(e.target.value)} placeholder="Type…">
              <option value="">— type —</option>
              {checklist.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
              <option value="other">Other</option>
            </SelectField>
          </div>
          <div className="sm:col-span-3">
            <div className="text-2xs font-medium mb-1 text-muted-foreground">URL</div>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…"
              className="input-base"
            />
          </div>
          <div className="sm:col-span-2">
            <button
              type="button"
              onClick={addDoc}
              disabled={busy || !name.trim()}
              className="btn-primary w-full justify-center"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              Add
            </button>
          </div>
        </div>
      </div>}
    </div>
  );
}
