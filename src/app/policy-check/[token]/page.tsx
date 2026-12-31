/** /policy-check/<token> — the client reads the insurer's proposal and confirms it, or says what to correct. */

import type { Metadata } from "next";
import { ProposalCheck } from "@/components/public/ProposalCheck";
import { PublicLinkMessage, PublicLinkShell } from "@/components/public/PublicLinkShell";
import { openPublicCheck } from "@/lib/insurance/issuance/client-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Check your proposal", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function PolicyCheckPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, c = await openPublicCheck(token);
  return (
    <PublicLinkShell firm={c.firm} tenantId={c.tenantId}>
      {"client" in c ? <ProposalCheck token={token} check={c} /> : <PublicLinkMessage title={c.state === "expired" ? "This link has expired" : "This link is no longer valid"} text="Please ask us for a new one." />}
    </PublicLinkShell>
  );
}
