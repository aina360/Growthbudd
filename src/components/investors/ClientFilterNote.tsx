import Link from "next/link";
import { X } from "lucide-react";
import { withTenant } from "@/db/client";
import { loadViewableInvestor } from "@/lib/investors/access";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A list narrowed to one client (`?investor=`) says so, with the way back. */
export function clientFilterId(v: string | undefined | null): string {
  return v && UUID_RE.test(v) ? v : "";
}

/**
 * "Showing <what> for <client> · Show all" — on a list the client page's
 * Related List opened. The name shows only for a client the viewer may open.
 */
export async function ClientFilterNote({
  session,
  investorId,
  what,
  clearHref,
}: {
  session: Parameters<typeof loadViewableInvestor>[1];
  investorId: string;
  what: string;
  clearHref: string;
}) {
  if (!investorId) return null;
  const inv = await withTenant(session.tenantId, (tx) => loadViewableInvestor(tx as any, session, investorId));
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-sm">
      <span>
        Showing {what} for{" "}
        {inv ? (
          <Link href={`/dashboard/investors/${inv.id}`} className="font-semibold text-primary hover:underline">{inv.name}</Link>
        ) : (
          <span className="font-semibold">one client</span>
        )}
      </span>
      <Link href={clearHref} className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
        <X className="size-3.5" aria-hidden /> Show all
      </Link>
    </div>
  );
}
