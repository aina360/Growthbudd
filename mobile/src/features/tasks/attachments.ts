/**
 * Files on a task (CRM `/api/tasks/[id]/attachments`): one multipart POST per
 * file (field `file`, 25 MB each), three at a time, so one bad file never
 * loses the others — the web's uploadTaskFiles (lib/tasks/upload-attachments).
 * Picking several at once, and attaching on New task, is the firm's
 * `taskAttachmentsMulti` flag (341dc3db); without it the task page attaches
 * one file at a time, as on the web.
 *
 * The pickers are required lazily, so this module (and New task) loads in
 * tests without the native picker modules.
 */

import { api } from "../../api/client";

/** The attachments route's own limit. */
export const TASK_FILE_MAX_BYTES = 25 * 1024 * 1024;
/** How many files one pick may add. */
export const TASK_FILES_MAX = 20;
export const TASK_ATTACHMENTS_FLAG = "taskAttachmentsMulti";

export interface PickedFile { uri: string; name: string; mime: string; size?: number | null }
export interface TaskAttachment { id: string; fileName: string; contentType: string | null; sizeBytes: number | null; uploadedBy?: string | null; uploaderName?: string | null; createdAt: string }
export interface UploadResult { uploaded: Array<{ file: PickedFile; attachment: unknown }>; failed: Array<{ file: PickedFile; error: string }> }

/** Add picked files to a list: no duplicates (same name and size), none over 25 MB, at most TASK_FILES_MAX. */
export function addPickedFiles(current: PickedFile[], picked: PickedFile[], max = TASK_FILES_MAX): { files: PickedFile[]; skipped: string[] } {
  const key = (f: PickedFile) => `${f.name}|${f.size ?? ""}`;
  const seen = new Set(current.map(key));
  const files = [...current];
  const skipped: string[] = [];
  for (const f of picked) {
    if (seen.has(key(f))) continue;
    if ((f.size ?? 0) > TASK_FILE_MAX_BYTES) { skipped.push(`${f.name} (over 25 MB)`); continue; }
    if (files.length >= max) { skipped.push(`${f.name} (${max} files at most)`); continue; }
    seen.add(key(f));
    files.push(f);
  }
  return { files, skipped };
}

export function fileSize(b?: number | null): string {
  if (b == null || !Number.isFinite(b) || b <= 0) return "";
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

type Send = (taskId: string, file: PickedFile) => Promise<{ attachment?: unknown }>;

const sendOne: Send = (taskId, file) => {
  const form = new FormData();
  form.append("file", { uri: file.uri, name: file.name, type: file.mime } as any);
  return api.upload<{ attachment: unknown }>(`/api/tasks/${taskId}/attachments`, form);
};

/** Upload each file on its own, `concurrency` at a time. */
export async function uploadTaskFiles(taskId: string, files: PickedFile[], send: Send = sendOne, concurrency = 3): Promise<UploadResult> {
  const out: UploadResult = { uploaded: [], failed: [] };
  let next = 0;
  async function worker() {
    while (next < files.length) {
      const file = files[next++];
      if ((file.size ?? 0) > TASK_FILE_MAX_BYTES) { out.failed.push({ file, error: "larger than 25 MB" }); continue; }
      try {
        const j = await send(taskId, file);
        out.uploaded.push({ file, attachment: j?.attachment ?? null });
      } catch (e: any) {
        out.failed.push({ file, error: typeof e?.message === "string" && e.message ? e.message : "upload failed" });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));
  return out;
}

/** What to say after uploading: every file, some, or none. */
export function uploadSummary(r: UploadResult): { ok: boolean; message: string } {
  const n = r.uploaded.length, total = n + r.failed.length;
  const plural = (k: number) => `${k} ${k === 1 ? "file" : "files"}`;
  if (!r.failed.length) return { ok: true, message: `${plural(n)} attached.` };
  const names = r.failed.map((f) => `${f.file.name} (${f.error})`).join(", ");
  return { ok: false, message: `${n} of ${total} files attached. Not attached: ${names}.` };
}

export type PickSource = "camera" | "library" | "files";

/** Open the camera, the photo library or the file picker; several at once when `multiple`. */
export async function pickTaskFiles(source: PickSource, multiple: boolean): Promise<PickedFile[]> {
  const stamp = () => new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  if (source === "files") {
    const DocumentPicker: typeof import("expo-document-picker") = require("expo-document-picker");
    const r = await DocumentPicker.getDocumentAsync({ type: "*/*", multiple, copyToCacheDirectory: true });
    if (r.canceled) return [];
    return (r.assets ?? []).map((a) => ({ uri: a.uri, name: a.name || `file-${stamp()}`, mime: a.mimeType ?? "application/octet-stream", size: a.size ?? null }));
  }
  const ImagePicker: typeof import("expo-image-picker") = require("expo-image-picker");
  const perm = source === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error(source === "camera" ? "Allow camera access to take a photo." : "Allow photo access to attach a picture.");
  const opts = { mediaTypes: ["images"] as any, quality: 0.8, allowsMultipleSelection: source === "library" && multiple };
  const r = source === "camera" ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled) return [];
  return (r.assets ?? []).map((a, i) => {
    const mime = a.mimeType ?? "image/jpeg";
    return { uri: a.uri, name: a.fileName || `photo-${stamp()}${i ? `-${i + 1}` : ""}.${mime.split("/")[1] ?? "jpg"}`, mime, size: a.fileSize ?? null };
  });
}
