/**
 * /dashboard/risk-profiles/general-link — the firm's general risk-profile link.
 *
 * Reached from Risk Profiles → "General link". The link is made the first time
 * anyone opens this page (lib/risk-profile/general-link.ts).
 */

import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Link2 } from "lucide-react";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { Card, CardHeader } from "@/components/ui/Card";
import { GeneralLinkPanel } from "@/components/risk-profile/GeneralLinkPanel";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { ensureRiskFormLink } from "@/lib/risk-profile/general-link";
import { appBaseUrl } from "@/lib/share-tokens/sample";

export const dynamic = "force-dynamic";

export default async function GeneralRiskLinkPage() {
  const session = await requireSession();
  const canManage = can(session.roles, "risk_profile.manage", session.permissions);
  if (!canManage) redirect("/dashboard/risk-profiles");

  // The link uses the host the user is signed in on, so a firm on its own
  // domain gets a link on that domain.
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? (host?.startsWith("localhost") ? "http" : "https");
  const origin = host ? `${proto}://${host}` : appBaseUrl();

  const link = await withTenant(session.tenantId, (tx) => ensureRiskFormLink(tx, session.tenantId));

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeaderCard
        title={<><Link2 className="size-6 text-muted-foreground" /> General risk-profile link</>}
        actions={<Link href="/dashboard/risk-profiles" className="text-sm text-primary hover:underline">Back to Risk Profiles</Link>}
      />

      <GeneralLinkPanel origin={origin} token={link.token} enabled={link.enabled} canManage={canManage} />

      <Card className="space-y-3 p-5">
        <CardHeader title="What the client sees" />
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
          <li>
            They type the <strong className="text-foreground">PAN and mobile number</strong> you hold for them. Both must belong
            to the same client, so the link is safe to send to anyone — it shows nothing until a client proves who they are.
          </li>
          <li>
            A client with <strong className="text-foreground">no risk profile</strong> gets the questionnaire to fill fresh; a client
            who already has one is offered an <strong className="text-foreground">update</strong>, which replaces it with a new
            version (the earlier answers stay on record).
          </li>
          <li>
            The answers are saved to <strong className="text-foreground">that client&apos;s existing record</strong> — risk category,
            score and review date — after they confirm with the code emailed to the address you hold, as with a link sent from
            the client&apos;s page.
          </li>
          <li>
            A child&apos;s risk profile follows the guardian&apos;s, so a minor is asked to contact you. Someone not yet a client
            is not found: add them as a lead and send their own link from the lead.
          </li>
          <li>Wrong PAN / mobile guesses are limited, so the link cannot be used to probe your client list.</li>
        </ul>
      </Card>
    </div>
  );
}
