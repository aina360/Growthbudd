"use client";

/**
 * Upload many RTA files at once (2026-12-02, Attitude Financial).
 *
 * The single-file dialog takes one file and needs its report type picked by hand; catching up on a registrar's
 * backlog (or a folder of downloads from their portal, which is the only way in for reports they deliver as
 * login-only links) meant doing that dozens of times. Here:
 *
 *  - drop or pick any number of files; each is recognised by its NAME exactly as the mailbox recognises an
 *    attachment (classifyMailback), and a file that cannot be recognised asks for its registrar and report type
 *    instead of guessing;
 *  - type the ZIP password(s) once, one per line — every password the CRM has saved is tried as well, and
 *    whichever typed one opens a file is kept for the automatic imports;
 *  - files are queued masters-first and oldest-first (lib/rta/bulk-order.ts), so the newest snapshot wins and
 *    registers find their folios;
 *  - each file goes straight to storage on a presigned URL and is queued by the same /api/rta-imports/upload the
 *    single-file dialog uses, so every guard there (capability, licence, key prefix, master mis-pick) still applies.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileUp, Loader2, Upload, X, XCircle, Clock, AlertTriangle } from "lucide-react";
import { RTA_FILE_TYPES } from "@/lib/rta/file-types";
import { classifyMailback } from "@/lib/rta/classify-mailback";
import { tallyBatch, uploadOrder } from "@/lib/rta/bulk-order";

type Source = "cams" | "kfintech";
type Phase = "ready" | "uploading" | "queued" | "error";
type Row = {
  id: string;
  file: File;
  source: Source | "";
  kind: string;
  /** The name told us what it is (no choice needed from the person). */
  recognised: boolean;
  skip: boolean;
  phase: Phase;
  message?: string;
  importId?: string;
  /** The import row's status once the importer has reached it. */
  finalStatus?: string;
  detail?: string;
};

const MAX_FILES = 100;
const ACCEPT = /\.(csv|txt|dat|tsv|zip|xls|xlsx)$/i;
const TERMINAL = new Set(["completed", "partial", "failed", "rejected"]);
const PUT_AHEAD = 3;

const sourceLabel = (s: string) => (s === "cams" ? "CAMS" : s === "kfintech" ? "KFintech" : "—");

function newRow(file: File): Row {
  const cls = classifyMailback(file.name, null, null);
  return {
    id: `${file.name}|${file.size}|${file.lastModified}`,
    file,
    source: (cls?.source as Source | undefined) ?? "",
    kind: cls?.kind ?? "",
    recognised: !!cls,
    skip: false,
    phase: "ready",
  };
}

export function BulkUploadDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [passwords, setPasswords] = useState("");
  const [remember, setRemember] = useState(true);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef(false);

  useEffect(() => {
    if (open) {
      cancelRef.current = false;
      setRows([]);
      setPasswords("");
      setRunning(false);
      setDone(false);
      setNote(null);
    }
  }, [open]);

  const patch = (id: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)));

  const kindsFor = useMemo(
    () => (source: string) => RTA_FILE_TYPES.filter((t) => !source || (t.sources as readonly string[]).includes(source)),
    [],
  );

  if (!open) return null;

  function addFiles(list: FileList | File[]) {
    const incoming = Array.from(list);
    const skipped: string[] = [];
    // Worked out here, not inside a state updater (which runs later — the note would be built from an empty list).
    const have = new Set(rows.map((r) => r.id));
    const next = [...rows];
    for (const f of incoming) {
      if (!ACCEPT.test(f.name)) { skipped.push(f.name); continue; }
      const r = newRow(f);
      if (have.has(r.id)) continue;
      if (next.length >= MAX_FILES) { skipped.push(f.name); continue; }
      have.add(r.id);
      next.push(r);
    }
    setRows(next);
    setNote(
      skipped.length
        ? `${skipped.length} file${skipped.length === 1 ? "" : "s"} left out (not a CSV / TXT / XLS / ZIP, or more than ${MAX_FILES} at once): ${skipped.slice(0, 3).join(", ")}${skipped.length > 3 ? "…" : ""}`
        : null,
    );
  }

  const active = rows.filter((r) => !r.skip);
  const unplaced = active.filter((r) => !r.source || !r.kind).length;
  const canStart = !running && !done && active.length > 0 && unplaced === 0;

  async function putOne(r: Row): Promise<{ key: string } | { error: string }> {
    try {
      const contentType = r.file.type || "application/octet-stream";
      const presRes = await fetch("/api/rta-imports/upload-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: r.file.name, contentType }),
      });
      const pres = await presRes.json().catch(() => ({}));
      if (!presRes.ok) return { error: pres.error ?? "Could not get an upload URL" };
      const putRes = await fetch(pres.url, { method: "PUT", body: r.file, headers: { "content-type": contentType } });
      if (!putRes.ok) return { error: `Upload to storage failed (HTTP ${putRes.status})` };
      return { key: pres.key as string };
    } catch (e: any) {
      return { error: e?.message ?? "Network error" };
    }
  }

  async function start() {
    setRunning(true);
    setNote(null);
    cancelRef.current = false;
    const typed = passwords.split(/\r?\n/).map((p) => p.replace(/[\r\n]+/g, "")).filter((p) => p.trim()).slice(0, 10);
    // Queue order is processing order — see lib/rta/bulk-order.ts.
    const queue = uploadOrder(active.map((r) => ({ ...r, name: r.file.name, lastModified: r.file.lastModified })));

    // Presign + PUT a few files ahead, but POST /upload strictly in order.
    const puts = new Map<number, Promise<{ key: string } | { error: string }>>();
    const startPut = (i: number) => {
      if (i < queue.length && !puts.has(i)) {
        patch(queue[i].id, { phase: "uploading", message: "Uploading…" });
        puts.set(i, putOne(queue[i]));
      }
    };
    for (let i = 0; i < Math.min(PUT_AHEAD, queue.length); i++) startPut(i);

    for (let i = 0; i < queue.length; i++) {
      if (cancelRef.current) return;
      const r = queue[i];
      const put = await puts.get(i)!;
      startPut(i + PUT_AHEAD);
      if ("error" in put) { patch(r.id, { phase: "error", message: put.error }); continue; }
      try {
        const res = await fetch("/api/rta-imports/upload", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            source: r.source,
            kind: r.kind,
            key: put.key,
            filename: r.file.name,
            typedPasswords: typed.length ? typed : undefined,
            rememberPassword: typed.length ? remember : undefined,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) patch(r.id, { phase: "error", message: data.error ?? `Upload failed (HTTP ${res.status})` });
        else patch(r.id, { phase: "queued", message: "Queued — waiting its turn", importId: data.importId });
      } catch (e: any) {
        patch(r.id, { phase: "error", message: e?.message ?? "Network error" });
      }
    }
    setRunning(false);
    setDone(true);
    router.refresh();
    void follow();
  }

  /** One list request every few seconds tells every queued file's progress. */
  async function follow() {
    const started = Date.now();
    while (!cancelRef.current && Date.now() - started < 12 * 60 * 1000) {
      await new Promise((r) => setTimeout(r, 5000));
      if (cancelRef.current) return;
      let list: Array<Record<string, any>> = [];
      try {
        const res = await fetch("/api/rta-imports", { cache: "no-store" });
        if (res.ok) list = ((await res.json()) as { rows: Array<Record<string, any>> }).rows;
      } catch { continue; }
      const byId = new Map(list.map((x) => [String(x.id), x]));
      let open = 0;
      setRows((rs) =>
        rs.map((r) => {
          if (!r.importId || (r.finalStatus && TERMINAL.has(r.finalStatus))) return r;
          const x = byId.get(r.importId);
          if (!x) { open++; return r; }
          const st = String(x.status);
          if (!TERMINAL.has(st)) { open++; return { ...r, finalStatus: st, message: st === "parsing" ? "Reading…" : "Queued — waiting its turn" }; }
          const imported = x.rows_imported ?? 0;
          const skipped = x.rows_skipped ?? 0;
          const detail =
            st === "completed" ? `${imported.toLocaleString("en-IN")} rows imported`
            : st === "partial" ? `${imported.toLocaleString("en-IN")} imported, ${skipped.toLocaleString("en-IN")} skipped`
            : st === "rejected" ? "Not opened — none of the passwords fit this file"
            : String(x.remarks ?? "Failed").slice(0, 200);
          return { ...r, finalStatus: st, message: undefined, detail };
        }),
      );
      router.refresh();
      if (open === 0) return;
    }
  }

  function close() {
    cancelRef.current = true;
    onClose();
  }

  const tally = tallyBatch(rows.filter((r) => r.importId).map((r) => r.finalStatus));
  const failedToQueue = rows.filter((r) => r.phase === "error").length;

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 animate-fade-in" onClick={close}>
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-border flex items-start justify-between sticky top-0 bg-card z-10">
          <div>
            <h2 className="text-lg font-bold tracking-tight">Upload many RTA files</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Drop every file you downloaded from CAMS or KFintech. Each one is recognised by its name; you only pick a type for the ones that cannot be.
            </p>
          </div>
          <button onClick={close} className="text-muted-foreground hover:text-foreground" aria-label="Close"><X className="size-5" /></button>
        </div>

        <div className="p-6 space-y-4">
          {!done && (
            <div
              className="border-2 border-dashed rounded-xl p-6 text-center cursor-pointer hover:bg-secondary/40"
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }}
            >
              <FileUp className="size-7 mx-auto text-muted-foreground" />
              <div className="mt-2 text-sm font-medium">Click to choose files, or drag them here</div>
              <div className="text-xs text-muted-foreground mt-0.5">CSV, TXT, XLS or password-protected ZIP — any size, up to {MAX_FILES} at a time.</div>
              <input
                ref={inputRef}
                type="file"
                multiple
                accept=".csv,.txt,.dat,.tsv,.zip,.xls,.xlsx"
                hidden
                onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }}
              />
            </div>
          )}

          {note && <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">{note}</div>}

          {rows.length > 0 && (
            <div className="border rounded-lg overflow-x-auto">
              <table className="w-full text-sm table-raw">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="px-3 py-2 font-medium">File</th>
                    <th className="py-2 font-medium">Registrar</th>
                    <th className="py-2 font-medium">Report</th>
                    <th className="py-2 pr-3 font-medium">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const locked = running || done;
                    return (
                      <tr key={r.id} className={`border-b last:border-0 align-top ${r.skip ? "opacity-50" : ""}`}>
                        <td className="px-3 py-2 max-w-[18rem]">
                          <div className="font-medium break-all">{r.file.name}</div>
                          <div className="text-2xs text-muted-foreground">{(r.file.size / 1024 / 1024 >= 1 ? `${(r.file.size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(r.file.size / 1024))} KB`)}</div>
                        </td>
                        <td className="py-2">
                          {r.recognised || locked ? (
                            <span className="text-xs uppercase tracking-wide">{sourceLabel(r.source)}</span>
                          ) : (
                            <select
                              value={r.source}
                              disabled={r.skip}
                              onChange={(e) => patch(r.id, { source: e.target.value as Source | "", kind: "" })}
                              className="border rounded-md px-2 py-1 text-xs bg-background"
                              aria-label={`Registrar for ${r.file.name}`}
                            >
                              <option value="">Choose…</option>
                              <option value="cams">CAMS</option>
                              <option value="kfintech">KFintech</option>
                            </select>
                          )}
                        </td>
                        <td className="py-2 max-w-[16rem]">
                          {r.recognised || locked ? (
                            <span className="text-xs">{RTA_FILE_TYPES.find((t) => t.kind === r.kind)?.label ?? "—"}</span>
                          ) : (
                            <select
                              value={r.kind}
                              disabled={r.skip || !r.source}
                              onChange={(e) => patch(r.id, { kind: e.target.value })}
                              className="border rounded-md px-2 py-1 text-xs bg-background max-w-full"
                              aria-label={`Report type for ${r.file.name}`}
                            >
                              <option value="">{r.source ? "Choose the report…" : "Pick the registrar first"}</option>
                              {kindsFor(r.source).map((t) => <option key={t.kind} value={t.kind}>{t.label}</option>)}
                            </select>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-xs">
                          {r.phase === "ready" && !locked && (
                            <button type="button" onClick={() => patch(r.id, { skip: !r.skip })} className="text-muted-foreground hover:text-foreground underline">
                              {r.skip ? "Include" : "Remove"}
                            </button>
                          )}
                          {r.phase === "uploading" && <span className="inline-flex items-center gap-1 text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> {r.message}</span>}
                          {r.phase === "error" && <span className="inline-flex items-start gap-1 text-rose-700"><XCircle className="size-3.5 mt-0.5 shrink-0" /> {r.message}</span>}
                          {r.phase === "queued" && !r.finalStatus && <span className="inline-flex items-center gap-1 text-muted-foreground"><Clock className="size-3.5" /> {r.message}</span>}
                          {r.phase === "queued" && r.finalStatus && !TERMINAL.has(r.finalStatus) && <span className="inline-flex items-center gap-1 text-muted-foreground"><Clock className="size-3.5" /> {r.message}</span>}
                          {r.phase === "queued" && r.finalStatus && TERMINAL.has(r.finalStatus) && (
                            <span className={`inline-flex items-start gap-1 ${r.finalStatus === "completed" ? "text-emerald-700" : r.finalStatus === "partial" ? "text-amber-700" : "text-rose-700"}`}>
                              {r.finalStatus === "completed" ? <CheckCircle2 className="size-3.5 mt-0.5 shrink-0" /> : r.finalStatus === "partial" ? <AlertTriangle className="size-3.5 mt-0.5 shrink-0" /> : <XCircle className="size-3.5 mt-0.5 shrink-0" />}
                              {r.detail}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {!done && rows.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">ZIP password(s) — one per line, only for password-protected ZIPs</label>
              <textarea
                value={passwords}
                onChange={(e) => setPasswords(e.target.value)}
                rows={3}
                disabled={running}
                autoComplete="off"
                spellCheck={false}
                placeholder={"Password for these files\n(a second one on the next line, if some were requested with another)"}
                className="w-full border rounded-lg px-3 py-2 text-sm bg-background font-mono"
              />
              <p className="text-2xs text-muted-foreground mt-1">
                Every password already saved in the CRM is tried too. A registrar can set a different password on each request, so if some files stay refused, add that password here and upload them again.
              </p>
              {passwords.trim() && (
                <label className="mt-1.5 flex items-start gap-2 text-xs text-muted-foreground cursor-pointer">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="mt-0.5" />
                  <span>Remember a password for the automatic imports when it opens a file — kept encrypted.</span>
                </label>
              )}
            </div>
          )}

          {done && (
            <div className="rounded-lg border border-border bg-secondary/40 px-4 py-3 text-sm space-y-1">
              <div className="font-medium">
                {rows.filter((r) => r.importId).length} file{rows.filter((r) => r.importId).length === 1 ? "" : "s"} queued
                {failedToQueue > 0 && <span className="text-rose-700"> · {failedToQueue} could not be uploaded</span>}
              </div>
              <div className="text-muted-foreground text-xs">
                {tally.imported} imported · {tally.partly} partly · {tally.refused} refused (password) · {tally.failed} failed · {tally.waiting} still waiting.
                The importer reads one file at a time for every firm, so a long list takes a while; you can close this — nothing is lost, and each file shows on RTA File Imports with its result.
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="text-xs text-muted-foreground">
              {rows.length === 0 ? "" : unplaced > 0 ? `${unplaced} file${unplaced === 1 ? " needs" : "s need"} a registrar and report type — or remove ${unplaced === 1 ? "it" : "them"}.` : `${active.length} file${active.length === 1 ? "" : "s"} ready.`}
            </div>
            <div className="flex gap-2">
              {!done && rows.length > 0 && !running && (
                <button type="button" onClick={() => setRows([])} className="btn-secondary text-sm">Clear list</button>
              )}
              <button type="button" onClick={close} className="btn-secondary text-sm">{done ? "Close" : "Cancel"}</button>
              {!done && (
                <button type="button" onClick={start} disabled={!canStart} className="btn-primary text-sm disabled:opacity-50 disabled:cursor-not-allowed">
                  {running ? <><Loader2 className="size-4 animate-spin" /> Uploading…</> : <><Upload className="size-4" /> Upload {active.length || ""} file{active.length === 1 ? "" : "s"}</>}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
