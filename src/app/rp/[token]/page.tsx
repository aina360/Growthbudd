/**
 * /rp/[token] — the firm's general risk-profile link.
 *
 * Public (PUBLIC_PATH_PREFIXES in middleware.ts): the random token says which
 * firm, and the page shows only the firm's name, logo and ARN. The client types
 * their PAN and mobile and is sent to their own questionnaire (/r/<token>) —
 * see lib/risk-profile/general-link.ts.
 */

import type { Metadata } from "next";
import { resolveRiskForm } from "@/lib/risk-profile/general-link";
import { GeneralRiskLookup } from "@/components/public/GeneralRiskLookup";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your risk profile",
  robots: { index: false, follow: false },
};

export default async function GeneralRiskProfilePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const form = await resolveRiskForm(token);

  if (!form || !form.enabled) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-secondary px-4">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center">
          <h1 className="text-lg font-semibold text-foreground">
            {form ? "This link is not taking risk profiles right now" : "This link is not valid"}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {form ? `Please contact ${form.firmName} directly.` : "Please check the link, or contact your advisor directly."}
          </p>
        </div>
      </main>
    );
  }

  return (
    <GeneralRiskLookup
      token={token}
      firm={{ name: form.firmName, logoUrl: form.logoUrl, primaryColor: form.primaryColor, arn: form.arn, tenantId: form.tenantId }}
    />
  );
}
