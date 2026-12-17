/**
 * /client/login — a firm's clients sign in with a code sent to their
 * registered mobile or email (lib/client-portal). The firm comes from the
 * invite link (?firm=), else the white-label host, else the last firm used
 * on this browser.
 */
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { withTenant } from "@/db/client";
import { resolveTenantByHost } from "@/lib/tenant/host";
import { loadClientFirm } from "@/lib/client-portal/firm";
import { readClientSession } from "@/lib/client-portal/session";
import { ClientLoginForm } from "@/components/client-portal/ClientLoginForm";
import { FirmMark, RegulatoryFooter } from "@/components/client-portal/Chrome";

export const dynamic = "force-dynamic";
export const metadata = { title: { absolute: "Sign in to your investments" } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ClientLoginPage({ searchParams }: { searchParams: Promise<{ firm?: string }> }) {
  if (await readClientSession()) redirect("/client");
  const sp = await searchParams;
  let firmId = sp.firm && UUID.test(sp.firm) ? sp.firm.toLowerCase() : null;
  if (!firmId) firmId = (await resolveTenantByHost((await headers()).get("host")))?.tenantId ?? null;
  if (!firmId) {
    const remembered = (await cookies()).get("mfd_client_firm")?.value;
    if (remembered && UUID.test(remembered)) firmId = remembered;
  }
  const firm = firmId ? await withTenant(firmId, (tx) => loadClientFirm(tx, firmId!)).catch(() => null) : null;

  return (
    <main className="min-h-screen bg-secondary/40 flex flex-col">
      <div className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm card-surface p-6 space-y-5">
          {firm ? <FirmMark firm={firm} /> : null}
          {!firm ? (
            <p className="text-sm text-muted-foreground">Open the sign-in link your distributor sent you.</p>
          ) : !firm.enabled ? (
            <p className="text-sm text-muted-foreground">Client login is not switched on for {firm.name} yet. Please contact your relationship manager.</p>
          ) : (
            <>
              <h1 className="text-lg font-semibold">Sign in to your investments</h1>
              <ClientLoginForm firmId={firm.id} />
            </>
          )}
        </div>
      </div>
      {firm ? <RegulatoryFooter firm={firm} /> : null}
    </main>
  );
}
