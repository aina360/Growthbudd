/**
 * Data Clean-up — tidy contact details, merge duplicate leads, and see who is
 * on WhatsApp. Owner tool (dashboard.view.owner), always inside the viewer's
 * own book. Logic in lib/data-cleanup/*.
 *
 *   ?tab=fixes       emails, mobiles, names, cities and states (default)
 *   ?tab=duplicates  duplicate leads, leads that are already clients
 *   ?tab=whatsapp    on WhatsApp / not on WhatsApp / not known yet
 */
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { EmptyState } from "@/components/common/EmptyState";
import { aliveClient } from "@/lib/metrics/scope";
import { canUseCleanup, cleanupScope } from "@/lib/data-cleanup/access";
import { recentBatches, scanCleanup } from "@/lib/data-cleanup/scan";
import { findLeadDuplicates, leadsAlreadyClients, recentLeadMerges } from "@/lib/data-cleanup/lead-duplicates";
import { notOnWhatsapp, whatsappCounts } from "@/lib/data-cleanup/whatsapp";
import { loadClientDuplicateClusters } from "@/lib/investors/duplicate-clusters";
import { CleanupFixes } from "@/components/data-cleanup/CleanupFixes";
import { LeadDuplicates } from "@/components/data-cleanup/LeadDuplicates";
import { WhatsappPanel } from "@/components/data-cleanup/WhatsappPanel";

export const dynamic = "force-dynamic";

const TABS = [
  { key: "fixes", label: "Fix details" },
  { key: "duplicates", label: "Duplicates" },
  { key: "whatsapp", label: "WhatsApp" },
] as const;
type Tab = (typeof TABS)[number]["key"];

export default async function DataCleanupPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  const sp = await searchParams;
  const tab: Tab = (TABS.find((t) => t.key === sp.tab)?.key ?? "fixes") as Tab;

  if (!canUseCleanup(session)) {
    return (
      <div className="max-w-3xl">
        <EmptyState icon={Sparkles} title="Data Clean-up" description="Only the owner, or someone the owner gives access, can clean up the firm's data." />
      </div>
    );
  }

  const data = await withTenant(
    session.tenantId,
    async (tx) => {
      const scope = await cleanupScope(tx, session);
      if (tab === "fixes") {
        return { tab, scan: await scanCleanup(tx, scope), batches: await recentBatches(tx, session.tenantId) } as const;
      }
      if (tab === "duplicates") {
        const groups = scope.leads ? await findLeadDuplicates(tx, session.tenantId, scope.leads) : [];
        const alreadyClients = scope.leads && scope.investors ? await leadsAlreadyClients(tx, session.tenantId, scope.leads, scope.investors) : [];
        const clientDupes = scope.investors ? (await loadClientDuplicateClusters(tx, session.tenantId, scope.investors)).clusters.length : 0;
        const recentMerges = scope.leads ? await recentLeadMerges(tx, session.tenantId, scope.leads) : [];
        return { tab, groups, alreadyClients, clientDupes, recentMerges } as const;
      }
      const clientWhere = scope.investors ? sql`${aliveClient("i")} AND ${scope.investors}` : null;
      const leadWhere = scope.leads ? sql`l.lost_reason IS DISTINCT FROM '__deleted__' AND l.converted_investor_id IS NULL AND ${scope.leads}` : null;
      return {
        tab,
        clients: clientWhere ? await whatsappCounts(tx, "investors", clientWhere) : null,
        leads: leadWhere ? await whatsappCounts(tx, "leads", leadWhere) : null,
        clientsNotOn: clientWhere ? await notOnWhatsapp(tx, "investors", clientWhere) : [],
        leadsNotOn: leadWhere ? await notOnWhatsapp(tx, "leads", leadWhere) : [],
      } as const;
    },
    { userId: session.userId, branchId: session.branchId, roles: session.roles }
  );

  return (
    <div className="space-y-5 max-w-7xl">
      <PageHeaderCard title={<><Sparkles className="size-6 text-primary" /> Data Clean-up</>} />

      <nav aria-label="Data Clean-up sections" className="border-b border-border">
        <ul className="-mb-px flex gap-1 overflow-x-auto">
          {TABS.map((t) => (
            <li key={t.key}>
              <Link
                href={`/dashboard/data-cleanup?tab=${t.key}`}
                aria-current={t.key === tab ? "page" : undefined}
                className={`inline-flex h-10 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors ${
                  t.key === tab ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {t.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {data.tab === "fixes" && <CleanupFixes fixes={data.scan.fixes} flags={data.scan.flags} scanned={data.scan.scanned} batches={data.batches} />}
      {data.tab === "duplicates" && <LeadDuplicates groups={data.groups} alreadyClients={data.alreadyClients} clientDupes={data.clientDupes} recentMerges={data.recentMerges} />}
      {data.tab === "whatsapp" && <WhatsappPanel clients={data.clients} leads={data.leads} clientsNotOn={data.clientsNotOn} leadsNotOn={data.leadsNotOn} />}
    </div>
  );
}
