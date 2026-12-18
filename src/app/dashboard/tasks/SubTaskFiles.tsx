"use client";

/**
 * A sub-task's own files (2026-12-18, the firm's request): "Attach file" on the
 * sub-task row, and its files as chips that download on a click. Stored as task
 * attachments that name the sub-task (task_attachments.sub_task_id), so they
 * also show in the task's Attachments panel — one shared list (task-files.ts).
 */

import { useEffect, useRef, useState } from "react";
import { Loader2, Paperclip, X } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { useCanDelete } from "@/components/common/CanDelete";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { TASK_FILES_MAX, TASK_FILE_MAX_BYTES, uploadTaskFiles } from "@/lib/tasks/upload-attachments";
import { loadTaskFileFlags, setTaskFiles, useTaskFiles, type TaskFile } from "./task-files";

export function SubTaskFiles({ taskId, subTaskId }: { taskId: string; subTaskId: string }) {
  const toast = useToast();
  const canDelete = useCanDelete();
  const all = useTaskFiles(taskId);
  const files = (all ?? []).filter((f) => f.subTaskId === subTaskId);
  const [busy, setBusy] = useState(false);
  const [multi, setMulti] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    void loadTaskFileFlags().then((f) => live && setMulti(f.multi));
    return () => {
      live = false;
    };
  }, []);

  async function attach(list: File[]) {
    if (list.length > TASK_FILES_MAX) {
      toast.error(`Pick up to ${TASK_FILES_MAX} files at a time`);
      return;
    }
    if (list.some((f) => f.size > TASK_FILE_MAX_BYTES) && list.length === 1) {
      toast.error("File exceeds 25 MB");
      return;
    }
    setBusy(true);
    try {
      const up = await uploadTaskFiles(taskId, list, 3, subTaskId);
      if (up.uploaded.length) {
        setTaskFiles(taskId, (prev) => [...up.uploaded.map((u) => ({ ...(u.attachment as TaskFile), uploaderName: null })), ...prev]);
      }
      if (up.failed.length) toast.error(`Not attached: ${up.failed.map((f) => `${f.file.name} (${f.error})`).join(", ")}`);
      else toast.success(up.uploaded.length === 1 ? "File attached to the sub-task" : `${up.uploaded.length} files attached to the sub-task`);
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = "";
    }
  }

  async function remove(id: string) {
    const before = all ?? [];
    setTaskFiles(taskId, (prev) => prev.filter((x) => x.id !== id));
    try {
      const res = await fetch(`/api/tasks/${taskId}/attachments/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
    } catch {
      setTaskFiles(taskId, () => before);
      toast.error("Couldn't remove the file");
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={() => ref.current?.click()}
        disabled={busy}
        className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2 py-0.5 text-2xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-60"
      >
        {busy ? <Loader2 className="size-3 animate-spin" /> : <Paperclip className="size-3" />}
        {files.length ? `Files · ${files.length}` : "Attach file"}
      </button>
      <input
        ref={ref}
        type="file"
        multiple={multi}
        className="hidden"
        aria-label="Attach a file to this sub-task"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          if (list.length) void attach(multi ? list : list.slice(0, 1));
        }}
      />
      {files.map((f) => (
        <span key={f.id} className="inline-flex max-w-full items-center gap-0.5 rounded-md border border-border bg-white py-0.5 pl-1.5 pr-0.5 text-2xs">
          <DownloadButton
            url={`/api/tasks/${taskId}/attachments/${f.id}/download`}
            filename={f.fileName}
            className="max-w-40 truncate text-left text-brand-cyan-deep hover:underline"
            ariaLabel={`Download ${f.fileName}`}
          >
            {f.fileName}
          </DownloadButton>
          {canDelete && (
            <button type="button" onClick={() => remove(f.id)} className="rounded p-0.5 text-muted-foreground hover:text-rose-600" aria-label={`Remove ${f.fileName}`}>
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
    </div>
  );
}
