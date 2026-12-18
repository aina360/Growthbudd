"use client";

/**
 * TaskAttachments — upload / list / download / delete files on a task.
 * Downloads use the secure DownloadButton so the API route never shows in
 * the browser chrome. Every file of the task is listed here, a sub-task's
 * files too (marked with their sub-task); the list is shared with the
 * sub-task rows (task-files.ts).
 */

import { FileDrop } from "@/components/ui/FileDrop";
import { useCanDelete } from "@/components/common/CanDelete";
import { useEffect, useRef, useState } from "react";
import { Loader2, Paperclip, Upload, Trash, Download } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { formatDate } from "@/lib/format";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { TASK_FILES_MAX, uploadTaskFiles } from "@/lib/tasks/upload-attachments";
import { loadTaskFileFlags, setTaskFiles, useTaskFiles, type TaskFile } from "./task-files";

type Attachment = TaskFile;

function fmtSize(b: number | null): string {
  if (!b) return "";
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

export function TaskAttachments({ taskId, subTasks = [] }: { taskId: string; subTasks?: Array<{ id: string; text: string }> }) {
  const toast = useToast();
  const canDelete = useCanDelete();
  const items = useTaskFiles(taskId);
  const setItems = (fn: (prev: Attachment[]) => Attachment[]) => setTaskFiles(taskId, fn);
  /** "Sub-task: <its text>" under a file attached to a sub-task still on the task. */
  const subTaskOf = (a: Attachment) => (a.subTaskId ? subTasks.find((x) => x.id === a.subTaskId)?.text ?? null : null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [multi, setMulti] = useState(false);
  // attachmentsTable: the Zoho layout — File name · Attached by · Date · Size.
  const [asTable, setAsTable] = useState(false);
  useEffect(() => {
    let live = true;
    void loadTaskFileFlags().then((f) => {
      if (!live) return;
      setMulti(f.multi);
      setAsTable(f.table);
    });
    return () => {
      live = false;
    };
  }, []);

  /** Several files in one go (flag): each uploads on its own, three at a time. */
  async function uploadMany(list: File[]) {
    if (list.length > TASK_FILES_MAX) {
      toast.error(`Pick up to ${TASK_FILES_MAX} files at a time`);
      return;
    }
    setUploading(true);
    try {
      const up = await uploadTaskFiles(taskId, list);
      if (up.uploaded.length) {
        setItems((prev) => [...up.uploaded.map((u) => ({ ...(u.attachment as Attachment), uploaderName: null })), ...prev]);
      }
      if (up.failed.length) toast.error(`Not attached: ${up.failed.map((f) => `${f.file.name} (${f.error})`).join(", ")}`);
      else toast.success(`${up.uploaded.length} ${up.uploaded.length === 1 ? "file" : "files"} attached`);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function upload(file: File) {
    if (file.size > 25 * 1024 * 1024) {
      toast.error("File exceeds 25 MB");
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/tasks/${taskId}/attachments`, { method: "POST", body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error ?? "Upload failed");
      setItems((prev) => [{ ...j.attachment, uploaderName: null }, ...prev]);
      toast.success("File attached");
    } catch (e: any) {
      toast.error(e?.message ?? "Upload failed");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove(id: string) {
    const prev = items;
    setItems((it) => it.filter((x) => x.id !== id));
    try {
      const res = await fetch(`/api/tasks/${taskId}/attachments/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
    } catch {
      setItems(() => prev ?? []);
      toast.error("Couldn't delete the file");
    }
  }

  return (
    <FileDrop><div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <h4 className="text-2xs uppercase font-bold text-muted-foreground flex items-center gap-1.5">
          <Paperclip className="size-3.5" /> Attachments
        </h4>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          className="btn-secondary text-2xs px-2 py-1 flex items-center gap-1.5"
        >
          {uploading ? <Loader2 className="size-3 animate-spin" /> : <Upload className="size-3" />} Upload
        </button>
        <input
          ref={fileRef}
          type="file"
          multiple={multi}
          className="hidden"
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []);
            if (multi && list.length) void uploadMany(list);
            else if (list[0]) void upload(list[0]);
          }}
        />
      </div>

      {items == null ? (
        <div className="flex items-center gap-2 text-2xs text-muted-foreground py-1">
          <Loader2 className="size-3.5 animate-spin" /> Loading…
        </div>
      ) : items.length === 0 ? (
        <div className="text-2xs text-muted-foreground">No files attached. Max 25 MB per file.</div>
      ) : asTable ? (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th className="text-left px-2.5 py-1.5 font-medium">File name</th>
                <th className="text-left px-2.5 py-1.5 font-medium">Attached by</th>
                <th className="text-left px-2.5 py-1.5 font-medium">Date</th>
                <th className="text-right px-2.5 py-1.5 font-medium">Size</th>
                <th className="relative px-2.5 py-1.5"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id} className="group">
                  <td className="px-2.5 py-1.5 max-w-xs">
                    <DownloadButton
                      url={`/api/tasks/${taskId}/attachments/${a.id}/download`}
                      filename={a.fileName}
                      className="truncate block text-left font-medium text-brand-cyan-deep hover:underline"
                      ariaLabel={`Download ${a.fileName}`}
                    >
                      {a.fileName}
                    </DownloadButton>
                    {subTaskOf(a) && <span className="block truncate text-2xs text-muted-foreground">Sub-task: {subTaskOf(a)}</span>}
                  </td>
                  <td className="px-2.5 py-1.5 whitespace-nowrap">{a.uploaderName ?? "You"}</td>
                  <td className="px-2.5 py-1.5 whitespace-nowrap">{formatDate(a.createdAt, "dateTime")}</td>
                  <td className="px-2.5 py-1.5 text-right whitespace-nowrap tabular-nums">{fmtSize(a.sizeBytes) || "—"}</td>
                  <td className="px-1 py-1 text-right whitespace-nowrap">
                    <DownloadButton
                      url={`/api/tasks/${taskId}/attachments/${a.id}/download`}
                      filename={a.fileName}
                      className="btn-icon text-muted-foreground hover:text-brand-cyan-deep"
                      ariaLabel="Download"
                    >
                      <Download className="size-3.5" />
                    </DownloadButton>
                    {canDelete && (
                      <button type="button" onClick={() => remove(a.id)} className="btn-icon text-muted-foreground hover:text-rose-600" aria-label="Delete attachment">
                        <Trash className="size-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="space-y-1.5">
          {items.map((a) => (
            <li key={a.id} className="group flex items-center gap-2 rounded-md border border-slate-100 bg-secondary/60 px-2.5 py-1.5">
              <Paperclip className="size-3.5 text-muted-foreground shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-foreground truncate">{a.fileName}</div>
                <div className="text-2xs text-muted-foreground truncate">
                  {fmtSize(a.sizeBytes)}{a.uploaderName ? ` · ${a.uploaderName}` : ""}{subTaskOf(a) ? ` · Sub-task: ${subTaskOf(a)}` : ""}
                </div>
              </div>
              <DownloadButton
                url={`/api/tasks/${taskId}/attachments/${a.id}/download`}
                filename={a.fileName}
                className="p-1 rounded text-muted-foreground hover:text-brand-cyan-deep"
                ariaLabel="Download"
              >
                <Download className="size-3.5" />
              </DownloadButton>
              {canDelete && (
                <button
                  type="button"
                  onClick={() => remove(a.id)}
                  className="p-1 rounded text-muted-foreground hover:text-rose-600 opacity-0 group-hover:opacity-100 transition-opacity"
                  aria-label="Delete attachment"
                >
                  <Trash className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div></FileDrop>
  );
}
