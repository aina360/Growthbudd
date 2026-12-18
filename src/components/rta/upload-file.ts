/**
 * The one way the browser uploads an RTA file: a presigned PUT straight to
 * storage, then the import is queued and its row polled until it finishes.
 * Shared by the Upload dialog and the Upload tab's report-code picker.
 * Returns null when the caller cancelled (dialog closed / page left).
 */
import type { RtaSource } from "@/db/schema/rta_imports";

export type Outcome = {
  importId?: string;
  /** "waiting" = uploaded fine, still in the importer's line — not a failure. */
  status: "completed" | "partial" | "failed" | "waiting";
  /** What the import row says while it waits: uploaded (in line) or parsing (being read). */
  waitingOn?: "uploaded" | "queued" | "parsing";
  duplicate?: boolean;
  rowsTotal?: number;
  rowsImported?: number;
  rowsSkipped?: number;
  rowsFailed?: number;
  errors?: Array<{ row: number; reason: string }>;
  error?: string;
};

export async function uploadRtaFile(
  { file, source, kind, password, rememberPassword }: { file: File; source: RtaSource; kind: string; password: string; rememberPassword: boolean },
  isCancelled: () => boolean = () => false
): Promise<Outcome | null> {
  try {
    const contentType = file.type || "application/octet-stream";
    // 1) Get a presigned S3 URL. 2) PUT the file DIRECTLY to S3 (bypasses the
    // app server's ~10MB body limit that truncated large zips). 3) Tell the
    // backend to QUEUE the parse — the heavy work runs in the background
    // worker so a large file never blocks/crashes the web server.
    const presRes = await fetch("/api/rta-imports/upload-url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ filename: file.name, contentType }),
    });
    const pres = await presRes.json();
    if (!presRes.ok) {
      return { status: "failed", error: pres.error ?? "Could not get an upload URL" };
    }
    const putRes = await fetch(pres.url, {
      method: "PUT",
      body: file,
      headers: { "content-type": contentType },
    });
    if (!putRes.ok) {
      return { status: "failed", error: `Direct upload to storage failed (HTTP ${putRes.status})` };
    }
    const res = await fetch("/api/rta-imports/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source, kind, key: pres.key, filename: file.name, password: password || undefined, rememberPassword: password ? rememberPassword : undefined }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { status: "failed", error: data.error ?? "Upload failed" };
    }

    // 4) The parse runs in the background worker. Poll the import row until
    //    it reaches a terminal status, then show the outcome.
    const importId = data.importId as string;
    const startedAt = Date.now();
    let lastSeen: string | undefined;
    const TIMEOUT_MS = 8 * 60 * 1000; // give big masters time on a small box
    while (!isCancelled()) {
      await new Promise((r) => setTimeout(r, 2000));
      if (isCancelled()) return null;
      let row: any = null;
      try {
        const sres = await fetch(`/api/rta-imports/${importId}`, { cache: "no-store" });
        if (sres.ok) row = await sres.json();
      } catch {
        // transient network blip — keep polling
      }
      const st = row?.status as string | undefined;
      if (st) lastSeen = st;
      if (st === "completed" || st === "partial" || st === "failed" || st === "rejected") {
        return {
          importId,
          // 'rejected' is NOT a duplicate (the importer re-reads a re-uploaded file
          // happily): it is a ZIP that none of the firm's saved passwords opens. It
          // used to be shown as "This file is already imported", which sent people
          // away believing the upload had worked.
          status: st === "rejected" ? "failed" : (st as Outcome["status"]),
          rowsTotal: row.rows_total ?? undefined,
          rowsImported: row.rows_imported ?? undefined,
          rowsSkipped: row.rows_skipped ?? undefined,
          rowsFailed: row.rows_failed ?? undefined,
          errors: row.errors ?? undefined,
          error: row.remarks ?? undefined,
        };
      }
      if (Date.now() - startedAt > TIMEOUT_MS) {
        // The file IS uploaded. The importer reads one file at a time for every
        // firm, so after eight minutes it may simply not have reached this one
        // yet. That is waiting, not failing — it used to be a red "Upload failed".
        return {
          importId,
          status: "waiting",
          waitingOn: lastSeen === "parsing" ? "parsing" : "uploaded",
        };
      }
    }
    return null;
  } catch (e: any) {
    return { status: "failed", error: e?.message ?? "Network error" };
  }
}
