"use client";

/**
 * Attendance sheet, material and certificates of a training. A manager chooses
 * whose certificate a file is; someone who only attended adds their own.
 */

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FileText, Trash2, Upload } from "lucide-react";
import { useCanDelete } from "@/components/common/CanDelete";
import { InlineEmpty } from "@/components/common/EmptyState";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { FileDrop } from "@/components/ui/FileDrop";
import { SelectField } from "@/components/ui/SelectField";
import { useToast } from "@/components/ui/Toast";
import { formatDate } from "@/lib/format";

const MAX_MB = 25;

export type FileItem = { id: string; fileName: string; sizeBytes: number | null; personName: string | null; createdAt: string; canRemove: boolean };

const size = (b: number | null) => (!b ? null : b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export function TrainingFiles({ trainingId, files, people, trainingFilesAllowed, ownOnly }: {
  trainingId: string;
  files: FileItem[];
  people: Array<{ userId: string; name: string }>;
  /** May attach the training's own files (material, attendance sheet), not only certificates. */
  trainingFilesAllowed: boolean;
  /** Attends the training: anything added is their own certificate. */
  ownOnly: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const canDelete = useCanDelete();
  const input = useRef<HTMLInputElement>(null);
  const [forUser, setForUser] = useState("");
  const [uploading, setUploading] = useState(false);
  const needsPerson = !ownOnly && !trainingFilesAllowed && !forUser;

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    if (needsPerson) {
      toast.error("Choose whose certificate this is first.");
      if (input.current) input.current.value = "";
      return;
    }
    setUploading(true);
    let added = 0;
    try {
      for (const file of Array.from(list)) {
        if (file.size > MAX_MB * 1024 * 1024) { toast.error(`${file.name} is larger than ${MAX_MB} MB.`); continue; }
        const form = new FormData();
        form.append("file", file);
        if (forUser) form.append("userId", forUser);
        const res = await fetch(`/api/trainings/${trainingId}/files`, { method: "POST", body: form });
        const body = await res.json().catch(() => ({}));
        if (res.ok) added++;
        else toast.error(body.error ?? `Could not add ${file.name}.`);
      }
      if (added) {
        toast.success(added === 1 ? "File added." : `${added} files added.`);
        router.refresh();
      }
    } catch {
      toast.error("Could not add the file. Check your connection and try again.");
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  };

  const remove = async (f: FileItem) => {
    if (!(await confirmDialog({ title: `Remove ${f.fileName}?`, message: "The file is removed from this training.", confirmLabel: "Remove", tone: "danger" }))) return;
    try {
      const res = await fetch(`/api/trainings/${trainingId}/files/${f.id}`, { method: "DELETE" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not remove the file.");
      toast.success("File removed.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove the file.");
    }
  };

  return (
    <FileDrop>
      <Card>
        <CardHeader title={files.length ? `Files (${files.length})` : "Files"} />
        <CardBody className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {!ownOnly && (
              <div className="w-full sm:w-72">
                <SelectField value={forUser} onChange={(e) => setForUser(e.target.value)} aria-label="Whose file is it" className="w-full">
                  <option value="">{trainingFilesAllowed ? "For the whole training" : "Whose certificate?"}</option>
                  {people.map((p) => <option key={p.userId} value={p.userId}>{p.name}&apos;s certificate</option>)}
                </SelectField>
              </div>
            )}
            <input ref={input} type="file" multiple className="hidden" aria-label="Add files to this training" onChange={(e) => upload(e.target.files)} />
            <Button type="button" variant="secondary" loading={uploading} onClick={() => input.current?.click()}>
              <Upload className="size-4" aria-hidden /> {ownOnly ? "Add my certificate" : "Add file"}
            </Button>
          </div>
          {files.length === 0 ? (
            <InlineEmpty message="No files yet." />
          ) : (
            <ul className="space-y-1.5">
              {files.map((f) => (
                <li key={f.id} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{f.fileName}</div>
                    <div className="text-2xs text-muted-foreground">
                      {[f.personName ? `${f.personName}'s certificate` : null, formatDate(f.createdAt), size(f.sizeBytes)].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <DownloadButton url={`/api/trainings/${trainingId}/files/${f.id}`} filename={f.fileName} className={buttonClass("ghost", "icon")} title="Download" ariaLabel={`Download ${f.fileName}`}>
                    <Download className="size-3.5" />
                  </DownloadButton>
                  {canDelete && f.canRemove && (
                    <button type="button" onClick={() => remove(f)} className={buttonClass("ghost", "icon", "hover:text-destructive")} title="Remove" aria-label={`Remove ${f.fileName}`}>
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </FileDrop>
  );
}
