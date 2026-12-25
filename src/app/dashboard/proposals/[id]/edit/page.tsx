/**
 * Edit a proposal in the builder. A draft is editable; a sent proposal opens
 * read-only (it is the record of what the client saw) — changes go into a new
 * version via Revise.
 */

import { redirect } from "next/navigation";
import { ProposalBuilder } from "@/components/proposals/builder/ProposalBuilder";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadViewableProposal } from "@/lib/proposals/access";
import { uploadedPdfOf } from "@/lib/proposals/uploaded-pdf-core";

export const dynamic = "force-dynamic";

export default async function EditProposalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  // An uploaded PDF has nothing to build.
  const p = await withTenant(session.tenantId, (tx) => loadViewableProposal(tx, session, id));
  if (uploadedPdfOf(p)) redirect(`/dashboard/proposals/${id}`);
  return <ProposalBuilder proposalId={id} />;
}
