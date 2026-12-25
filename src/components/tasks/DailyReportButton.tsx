"use client";

/** "Daily report" on the Tasks and Attendance pages: pick a date, download that day's report as a PDF. */

import { useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";

export function DailyReportButton({
  today,
  yesterday,
  endpoint = "/api/tasks/daily-report",
  title = "Daily task report",
  filePrefix = "daily-task-report",
}: {
  today: string;
  yesterday: string;
  endpoint?: string;
  title?: string;
  filePrefix?: string;
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(yesterday);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${endpoint}?date=${date}`, { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "The report could not be made. Try again.");
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `${filePrefix}-${date}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Some browsers start the save after click() returns.
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The report could not be made. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        icon={<Download className="size-4" />}
        onClick={() => {
          setDate(yesterday);
          setError(null);
          setOpen(true);
        }}
      >
        Daily report
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>Choose the day. The report downloads as a PDF.</DialogDescription>
          </DialogHeader>
          <label className="mt-4 block space-y-1">
            <span className="text-sm font-medium">Date</span>
            <DateField value={date} max={today} onChange={(e) => setDate(e.target.value)} className="w-full" />
          </label>
          {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" loading={busy} disabled={!date} onClick={download}>Download</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
