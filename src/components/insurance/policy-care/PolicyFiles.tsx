"use client";

/** "Files" on a policy: the policy copy, proposal, KYC papers and the rest, added by picking or dropping. */
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Trash2, Upload } from "lucide-react";
import { useCanDelete } from "@/components/common/CanDelete";
import { InlineEmpty } from "@/components/common/EmptyState";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { FileDrop } from "@/components/ui/FileDrop";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { formatDate } from "@/lib/format";
import { FILE_KIND_LABEL, FILE_KINDS, POLICY_FILE_ACCEPT, type FileKind, type PolicyFile } from "@/lib/insurance/policy-care/core";
import type { ZohoPolicyFile } from "@/lib/insurance/policy-care/zoho-files";
import { messageOf, send } from "../commission/api";

const MAX = 25 * 1024 * 1024;
const size = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function PolicyFiles({ policyId, files, zoho = [], canWrite }: { policyId: string; files: PolicyFile[]; zoho?: ZohoPolicyFile[]; canWrite: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const canDelete = useCanDelete();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<FileKind>("policy");
  const [busy, setBusy] = useState(false);
  const base = `/api/insurance/${policyId}/files`;

  const upload = async (list: FileList | null) => {
    const picked = Array.from(list ?? []);
    if (!picked.length) return;
    setBusy(true);
    let done = 0;
    for (const f of picked) {
      try {
        if (f.size > MAX) throw new Error("The file is larger than 25 MB.");
        const body = new FormData();
        body.set("file", f);
        body.set("kind", kind);
        await send(base, "POST", body);
        done++;
      } catch (e) {
        toast.error(`${f.name}: ${messageOf(e)}`);
      }
    }
    if (input.current) input.current.value = "";
    setBusy(false);
    if (done) { toast.success(done === 1 ? "File added." : `${done} files added.`); router.refresh(); }
  };

  const remove = async (f: PolicyFile) => {
    if (!(await confirmDialog({ title: "Delete this file?", message: `${f.name} will be removed from the policy. This cannot be undone.`, confirmLabel: "Delete", tone: "danger" }))) return;
    setBusy(true);
    try {
      await send(`${base}/${f.fileId}`, "DELETE");
      toast.success("File deleted.");
      router.refresh();
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card-surface p-5">
      <FileDrop className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="section-title">Files</h2>
          {canWrite && (
            <div className="flex flex-wrap items-center gap-2">
              <Select ariaLabel="What the file is" className="w-44" value={kind} onChange={(v) => setKind(v as FileKind)} options={FILE_KINDS.map((k) => ({ value: k, label: FILE_KIND_LABEL[k] }))} />
              <Button size="sm" loading={busy} icon={<Upload className="size-4" aria-hidden />} onClick={() => input.current?.click()}>Add file</Button>
              <input ref={input} type="file" multiple accept={POLICY_FILE_ACCEPT} className="hidden" aria-label="Add a file to this policy" disabled={busy} onChange={(e) => upload(e.target.files)} />
            </div>
          )}
        </div>
        {files.length + zoho.length === 0 ? <InlineEmpty message="No files on this policy." /> : (
          <ul className="divide-y">
            {[...files].reverse().map((f) => (
              <li key={f.fileId} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium" title={f.name}>{f.name}</div>
                  <div className="text-xs text-muted-foreground">{formatDate(f.uploadedAt)} · {size(f.size)}</div>
                </div>
                <Badge>{FILE_KIND_LABEL[f.kind] ?? "Other"}</Badge>
                <DownloadButton url={`${base}/${f.fileId}`} filename={f.name} className="btn-icon" title="Download" ariaLabel={`Download ${f.name}`}><Download className="size-4" /></DownloadButton>
                {canWrite && canDelete && (
                  <button type="button" className="btn-icon hover:text-destructive" title="Delete" aria-label={`Delete ${f.name}`} disabled={busy} onClick={() => remove(f)}><Trash2 className="size-4" /></button>
                )}
              </li>
            ))}
            {zoho.map((f) => (
              <li key={f.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium" title={f.name}>{f.name}</div>
                  {f.size != null && <div className="text-xs text-muted-foreground">{size(f.size)}</div>}
                </div>
                <Badge>From Zoho</Badge>
                <DownloadButton url={`${base}/${f.id}`} filename={f.name} className="btn-icon" title="Download" ariaLabel={`Download ${f.name}`}><Download className="size-4" /></DownloadButton>
              </li>
            ))}
          </ul>
        )}
      </FileDrop>
    </section>
  );
}
