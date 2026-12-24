/**
 * /book/[token] — a team member's meeting booking page.
 *
 * Public (PUBLIC_PATH_PREFIXES in middleware.ts): the random token in the link
 * is the person's. The page shows the firm's branding, the person's name and
 * the times they are free. A booking becomes a meeting in the CRM — see
 * lib/booking/book.ts.
 */

import type { Metadata } from "next";
import { resolveBookingPage } from "@/lib/booking/page";
import { PublicBookingPage } from "@/components/booking/PublicBookingPage";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Book a meeting",
  robots: { index: false, follow: false },
};

export default async function BookPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const page = await resolveBookingPage(token);

  if (!page) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-secondary px-4">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center">
          <h1 className="text-lg font-semibold text-foreground">This booking link is not available</h1>
          <p className="mt-2 text-sm text-muted-foreground">Please contact the firm directly.</p>
        </div>
      </main>
    );
  }

  const { firm, owner, settings } = page;
  return (
    <PublicBookingPage
      token={token}
      firm={firm}
      personName={owner.name.replace(/\s*\([^)]*\)\s*$/, "") || owner.name}
      title={settings.title}
      durationMinutes={settings.durationMinutes}
      mode={settings.mode}
      officeAddress={settings.mode === "office" ? settings.location : null}
    />
  );
}
