"use client";

/**
 * The Upload tab's picker (2026-12-18, the firm's request, after their old back
 * office): choose the kind of file, then the registrar's report by its CODE
 * ("CAMS Transaction file (WBR2)"), then the file — one row. The code decides
 * the registrar and the import, so there is no separate "which registrar"
 * step. Uploads through the same path as the Upload dialog (upload-file.ts).
 */
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload, Loader2 } from "lucide-react";
import { Select } from "@/components/ui/Select";
import { FileDrop } from "@/components/ui/FileDrop";
import { buttonClass } from "@/components/ui/button-class";
import { OutcomePanel } from "@/components/rta/UploadDialog";
import { uploadRtaFile, type Outcome } from "@/components/rta/upload-file";
import { REPORT_CODES, REPORT_GROUPS, reportCodeLabel, type ReportGroup } from "@/lib/rta/report-codes";

export function ReportCodeUpload() {
  const router = useRouter();
  const [group, setGroup] = useState<ReportGroup>("transaction");
  const [reportId, setReportId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);

  const options = REPORT_CODES.filter((r) => r.group === group);
  const report = REPORT_CODES.find((r) => r.id === reportId) ?? null;

  function reset() {
    cancelled.current = true;
    setFile(null);
    setPassword("");
    setOutcome(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function upload() {
    if (!report || !file) return;
    cancelled.current = false;
    setBusy(true);
    setOutcome(null);
    try {
      const result = await uploadRtaFile(
        { file, source: report.source, kind: report.kind, password, rememberPassword: true },
        () => cancelled.current
      );
      if (!result) return;
      setOutcome(result);
      if (result.status === "completed" || result.status === "partial") router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card-surface p-4 space-y-4">
      <div>
        <div className="text-sm font-medium mb-2">Choose file type</div>
        <div role="tablist" aria-label="File type" className="flex flex-wrap gap-2">
          {REPORT_GROUPS.map((g) => (
            <button
              key={g.key}
              type="button"
              role="tab"
              aria-selected={group === g.key}
              disabled={busy}
              onClick={() => {
                setGroup(g.key);
                setReportId("");
              }}
              className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
                group === g.key ? "border-primary bg-primary/10 text-primary" : "border-border bg-card text-foreground hover:bg-secondary"
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>
      </div>

      {outcome ? (
        <OutcomePanel outcome={outcome} onAnother={reset} onClose={reset} />
      ) : (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,0.7fr)_auto] lg:items-end">
          <div>
            <div className="text-sm font-medium mb-1">Report</div>
            <Select
              value={reportId}
              onChange={setReportId}
              placeholder="Select the registrar report"
              menuMaxWidth={460}
              ariaLabel="Report"
              options={options.map((r) => ({ value: r.id, label: reportCodeLabel(r) }))}
            />
          </div>
          <FileDrop label="Drop the file">
            <div className="text-sm font-medium mb-1">File</div>
            <div className="flex min-w-0 rounded-lg border border-border bg-background">
              <span className={`min-w-0 flex-1 truncate px-3 py-2 text-sm ${file ? "" : "text-muted-foreground"}`}>
                {file ? file.name : "No file chosen"}
              </span>
              <button type="button" onClick={() => inputRef.current?.click()} disabled={busy} className={buttonClass("secondary", "sm") + " m-1"}>
                Browse
              </button>
              <input
                ref={inputRef}
                type="file"
                accept=".csv,.txt,.dat,.tsv,.zip,.xls,.xlsx,.dbf"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                hidden
              />
            </div>
          </FileDrop>
          <div>
            <label htmlFor="rta-zip-password" className="block text-sm font-medium mb-1">ZIP password</label>
            <input
              id="rta-zip-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Only for a locked ZIP"
              autoComplete="off"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
            />
          </div>
          <button type="button" onClick={upload} disabled={!report || !file || busy} className={buttonClass("primary")}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {busy ? "Importing…" : "Upload"}
          </button>
        </div>
      )}

      {report && !outcome && (
        <p className="text-xs text-muted-foreground">
          {report.formats} · {report.frequency.toLowerCase()}
          {report.approx ? " · code not yet confirmed on a real file: the importer also recognises it by its columns" : ""}
        </p>
      )}
    </section>
  );
}
