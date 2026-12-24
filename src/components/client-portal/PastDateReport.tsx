"use client";

/** Choose a past date, then open or save the portfolio as it stood that day. */
import { useState } from "react";
import { DateField } from "@/components/ui/DateField";
import { buttonClass } from "@/components/ui/button-class";
import { DownloadButton, OpenDocButton } from "@/components/common/SecureLinkButtons";

export function PastDateReport({ min, max, start }: { min: string; max: string; start: string }) {
  const [on, setOn] = useState(start);
  const url = `/api/client/reports/past?on=${on}`;
  return (
    <>
      <DateField value={on} min={min} max={max} onChange={(e) => setOn(e.target.value)} size="sm" className="w-36" title="Date" />
      <OpenDocButton url={url} disabled={!on} className={buttonClass("secondary", "sm")}>View</OpenDocButton>
      <DownloadButton url={`${url}&download=1`} disabled={!on} className={buttonClass("ghost", "sm")}>Download</DownloadButton>
    </>
  );
}
