"use client";

/**
 * The print preview of an exported PDF report: the file on screen with Print
 * and Download. The browser's own PDF toolbar is hidden, so there is one of
 * each button and Download keeps the report's file name.
 */

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Download, ExternalLink, Loader2, Printer } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { buttonClass } from "@/components/ui/button-class";
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/Dialog";

export function PdfPrintPreview({
  blob,
  fileName,
  rows,
  onBack,
}: {
  blob: Blob;
  fileName: string;
  rows: number;
  onBack: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // Some phone browsers have no PDF viewer of their own: nothing to show or print in a frame.
  const canShow = typeof navigator === "undefined" || navigator.pdfViewerEnabled !== false;

  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  function print() {
    try {
      const w = frame.current?.contentWindow;
      if (!w) throw new Error("no preview");
      w.focus();
      w.print();
    } catch {
      // A browser that won't print from the frame prints from its own tab.
      if (url) window.open(url, "_blank");
    }
  }

  function download() {
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  return (
    <DialogContent key="preview" className="flex h-[90vh] max-h-[90vh] max-w-5xl flex-col gap-3">
      <DialogHeader>
        <DialogTitle>Print preview</DialogTitle>
        <DialogDescription>
          {fileName} · {rows.toLocaleString("en-IN")} {rows === 1 ? "row" : "rows"}
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={onBack}>Change fields</Button>
        <div className="flex flex-wrap items-center gap-2">
          {canShow && url && (
            <a href={url} target="_blank" rel="noreferrer" className={buttonClass("ghost")}>
              <ExternalLink className="size-4" /> Open in new tab
            </a>
          )}
          <Button variant={canShow ? "secondary" : "primary"} icon={<Download className="size-4" />} onClick={download} disabled={!url}>
            Download PDF
          </Button>
          {canShow && (
            <Button variant="primary" icon={<Printer className="size-4" />} onClick={print} disabled={!loaded}>Print</Button>
          )}
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border bg-muted">
        {!canShow ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            This browser can&apos;t show a PDF here. Download it, then open it to print.
          </p>
        ) : (
          <>
            {!loaded && (
              <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-5 animate-spin" /> Preparing preview…
              </div>
            )}
            {url && (
              <iframe
                ref={frame}
                src={`${url}#toolbar=0&navpanes=0&view=FitH`}
                title="Print preview"
                onLoad={() => setLoaded(true)}
                className={`relative block h-full w-full border-0 ${loaded ? "opacity-100" : "opacity-0"}`}
              />
            )}
          </>
        )}
      </div>
    </DialogContent>
  );
}
