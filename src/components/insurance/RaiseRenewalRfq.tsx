"use client";

/** "Renewal RFQ" on a policy: raises it and opens it, or opens the one already raised. */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileQuestion } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { buttonClass } from "@/components/ui/button-class";
import { notify } from "@/components/ui/Toast";

export function RaiseRenewalRfq({ policyId, raised }: { policyId: string; raised: { opportunityId: string; rfqNo: string } | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (raised) return <Link href={`/dashboard/opportunities/${raised.opportunityId}`} className={buttonClass("secondary", "sm")}><FileQuestion className="size-3.5" aria-hidden /> {raised.rfqNo}</Link>;

  async function raise() {
    setBusy(true);
    try {
      const res = await fetch(`/api/insurance/${policyId}/rfq`, { method: "POST" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { notify.error(j.error ?? "Could not raise it"); router.refresh(); return; }
      notify.success(`${j.rfqNo} raised`);
      router.push(`/dashboard/opportunities/${j.opportunityId}`);
    } catch {
      notify.error("Could not reach the server");
    } finally {
      setBusy(false);
    }
  }
  return <Button size="sm" loading={busy} icon={<FileQuestion className="size-3.5" />} onClick={raise}>Renewal RFQ</Button>;
}
