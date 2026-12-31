/** /policy-form/<token> — the client fills the details and papers their insurer needs (lib/insurance/issuance/client-form.ts). */

import type { Metadata } from "next";
import { PolicyForm } from "@/components/public/PolicyForm";
import { PublicLinkMessage, PublicLinkShell } from "@/components/public/PublicLinkShell";
import { openPublicForm } from "@/lib/insurance/issuance/client-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Insurance form", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function PolicyFormPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, f = await openPublicForm(token);
  return (
    <PublicLinkShell firm={f.firm} tenantId={f.tenantId}>
      {f.state === "open" ? <PolicyForm token={token} form={f} />
        : f.state === "done" ? <PublicLinkMessage title="We have your form. Thank you." text="If something changes, please tell us." />
        : f.state === "expired" ? <PublicLinkMessage title="This link has expired" text="Please ask us for a new one." />
        : <PublicLinkMessage title="This link is no longer valid" text="Please ask us for a new one." />}
    </PublicLinkShell>
  );
}
