/**
 * Public proposal approval page — /p/<token>.
 *
 * The client sees every recommendation, ticks the ones they accept, types
 * their name and accepts — or asks for a change instead. Coming back to the
 * link after answering shows what they agreed, read-only, with their copy to
 * download.
 *
 * `?do=approve` / `?do=modify` (the proposal email's two buttons) opens the
 * page on that answer. Schemes beyond the client's risk appetite are marked,
 * and accepting one needs the client's acknowledgement (lib/proposals/appetite).
 *
 * It used to show only a title and a total, with a "Read the full proposal"
 * link that needed a CRM login. A client on WhatsApp had no other copy, so
 * they were approving a document they could not open.
 */

import { eq } from "drizzle-orm";
import { FileSignature } from "lucide-react";
import { formatArn } from "@/lib/branding/arn";
import { withSystem } from "@/db/client";
import { proposals, tenants } from "@/db/schema";
import { resolveShareToken } from "@/lib/share-tokens";
import { formatDate } from "@/lib/format";
import { PROPOSAL_ACCEPTANCE_TEXT } from "@/lib/proposals/public-link";
import { buysNothing, goesInto, isLeaving, isPortfolioChange, itemAmountText, itemKindLabel, itemName, itemRiskLabel, recommendationType } from "@/lib/proposals/items";
import { PrivacyNoticeLink } from "@/components/privacy/PrivacyNoticeLink";
import { performanceText, sipText } from "@/lib/mf/scheme-performance-core";
import { PublicProposalApproval } from "@/components/public/PublicProposalApproval";
import { loadProposalAppetite } from "@/lib/proposals/appetite";
import { loadProposalPeople } from "@/lib/proposals/members";
import { memberNameOf, peopleOnLines } from "@/lib/proposals/members-core";
import { proposalAllocation } from "@/lib/proposals/allocation";
import { goalEffect } from "@/lib/proposals/goal-effect";
import { REPURCHASE_NOTE, SIP_CHANGE_NOTE, SIP_STOP_NOTE, factsText, taxText } from "@/lib/proposals/tax-text";
import { nfoText } from "@/lib/mf/nfo-core";
import { acceptOtpEmail } from "@/lib/proposals/accept-otp";
import { maskEmail } from "@/lib/public-otp";

export const dynamic = "force-dynamic";

export default async function PublicProposalApprovalPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ do?: string }>;
}) {
  const { token } = await params;
  const action = (await searchParams).do;
  const intent = action === "approve" || action === "modify" ? action : null;
  let info: Awaited<ReturnType<typeof resolveShareToken>>;
  try {
    // Answered links still open, read-only (see the header).
    info = await resolveShareToken(token, { allowUsed: true });
  } catch (e: any) {
    return <ErrorScreen message={e?.message ?? "This link is no longer valid"} />;
  }
  if (info.kind !== "proposal_approval") {
    return <ErrorScreen message="This link is not a proposal approval form." />;
  }

  const { tenant, proposal, appetite, people, otpTo } = await withSystem(async (tx) => {
    const [t] = await tx.select().from(tenants).where(eq(tenants.id, info.tenantId));
    const [p] = await tx.select().from(proposals).where(eq(proposals.id, info.subjectId));
    const appetite = p
      ? await loadProposalAppetite(tx, info.tenantId, {
          investorId: p.investorId, familyId: p.familyId ?? null, leadId: p.leadId, products: p.products,
        })
      : { profile: null, above: [] };
    // Today's mix vs after this proposal, and the goals it moves — only while
    // it is still a proposal (after the client acts, "today" includes it).
    const open = !!p && ["sent", "viewed", "ready", "changes_requested"].includes(String(p.status));
    const people = open && p
      ? await loadProposalPeople(tx, info.tenantId, { investorId: p.investorId, familyId: p.familyId ?? null, leadId: p.leadId }, p.products).catch(() => null)
      : null;
    const otpEmail = open && p ? await acceptOtpEmail(tx, info.tenantId, p) : null;
    return { tenant: t, proposal: p, appetite, people, otpTo: otpEmail ? maskEmail(otpEmail) : null };
  });
  const beyond = new Set(appetite.above.map((a) => a.index));

  if (!proposal) return <ErrorScreen message="Proposal not found." />;

  const firm = tenant?.displayName ?? tenant?.legalName ?? "Your mutual fund distributor";
  const products = Array.isArray(proposal.products) ? (proposal.products as any[]) : [];
  const expired = !!proposal.validUntil && new Date(proposal.validUntil as any) < new Date();

  return (
    <div className="min-h-screen bg-secondary">
      <header className="bg-white border-b">
        <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <FileSignature className="size-5 text-brand-cyan shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold truncate">{firm}</div>
              <div className="text-2xs text-muted-foreground">AMFI Registered Mutual Fund Distributor</div>
            </div>
          </div>
          <div className="text-2xs text-muted-foreground shrink-0">{formatArn(tenant?.arn)}</div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6">
        <PublicProposalApproval
          tokenId={info.id}
          answered={!!info.usedAt}
          intent={intent}
          riskProfile={appetite.profile}
          proposal={{
            number: proposal.proposalNumber ?? "",
            version: proposal.version ?? 1,
            title: proposal.title,
            summary: proposal.summary ?? null,
            recipientName: proposal.recipientName ?? "",
            status: proposal.status,
            validUntil: proposal.validUntil ? formatDate(new Date(proposal.validUntil as any)) : null,
            expired,
            acceptedAt: proposal.acceptedAt ? formatDate(new Date(proposal.acceptedAt as any)) : null,
            acceptedItems: (proposal.acceptedItems as number[] | null) ?? null,
            changeRequestNote: proposal.changeRequestNote ?? null,
            pdfUrl: `/api/public/proposals/pdf?token=${encodeURIComponent(info.id)}`,
            items: products.map((it, i) => ({
              name: itemName(it),
              member: memberNameOf(it),
              change: isPortfolioChange(recommendationType(it)),
              kind: itemKindLabel(it),
              amount: itemAmountText(it),
              // A stopped SIP or a redemption buys nothing, so it has no risk level.
              risk: buysNothing(it) ? null : goesInto(recommendationType(it)) && itemRiskLabel(it) ? `New scheme: ${itemRiskLabel(it)}` : itemRiskLabel(it),
              goal: (it?.goal as string | undefined) ?? null,
              amc: (it?.amcName ?? it?.insurer ?? it?.manager ?? it?.company ?? null) as string | null,
              beyond: beyond.has(i),
              returns: returnsLine(it),
              extra: extraLines(it),
            })),
            allocation: people ? proposalAllocation(people, products) : null,
            goals: (people ? peopleOnLines(products, people).flatMap((s) => s.goals) : []).flatMap((g) => {
              const e = goalEffect(g, products);
              return e ? [`${g.name}: on track for ${e.beforePct}% of the target today, ${e.afterPct}% with this proposal.`] : [];
            }),
          }}
          acceptanceText={PROPOSAL_ACCEPTANCE_TEXT}
          otpTo={otpTo}
        />
      </main>

      <footer className="max-w-3xl mx-auto px-4 py-6 text-2xs text-muted-foreground text-center">
        Mutual fund investments are subject to market risks. Read all scheme related documents carefully.
        {products.some((it) => returnsLine(it)) ? " Past performance may or may not be sustained in future." : null}
        {tenant?.arn ? <> · {firm} · {formatArn(tenant.arn)}</> : null}
        <PrivacyNoticeLink tenantId={info.tenantId} firmName={firm} className="mt-2" />
      </footer>
    </div>
  );
}

/** A scheme's expense ratio / benchmark, a switch's or redemption's tax. */
function extraLines(it: any): string[] {
  if (it?.kind !== "mf") return [];
  const rt = recommendationType(it);
  if (rt === "sip_stop") return [SIP_STOP_NOTE];
  if (rt === "sip_change") return [SIP_CHANGE_NOTE];
  const leaving = isLeaving(rt);
  return [
    leaving ? taxText(it.taxEstimate) : factsText(it.schemeFacts),
    leaving ? null : nfoText(it.nfo),
    rt === "redeem_repurchase" ? REPURCHASE_NOTE : null,
  ].filter((x): x is string => !!x);
}

/** The scheme's past returns as frozen on the proposal, for the client's page. */
function returnsLine(it: any): string | null {
  if (it?.kind !== "mf") return null;
  const rt = recommendationType(it);
  if (isLeaving(rt) && goesInto(rt)) {
    const tt = performanceText(it.toPerformance);
    if (!tt) return null;
    return it.toPerformance.withheld ? tt : `${it.toSchemeName}: past returns ${tt} (NAV as on ${formatDate(it.toPerformance.asOf)})`;
  }
  if (isPortfolioChange(rt)) return null;
  const t = performanceText(it.performance);
  if (!t) return null;
  if (it.performance.withheld) return t;
  const sip = rt === "sip" ? sipText(it.performance, it.monthlyAmount) : null;
  return `Past returns: ${t} (NAV as on ${formatDate(it.performance.asOf)})${sip ? `. SIP: ${sip}` : ""}`;
}

function ErrorScreen({ message }: { message: string }) {
  return (
    <div className="min-h-screen bg-secondary grid place-items-center p-6">
      <div className="max-w-md bg-white rounded-lg shadow p-6 text-center">
        <FileSignature className="size-10 text-rose-600 mx-auto" />
        <h1 className="text-lg font-semibold mt-3">Link unavailable</h1>
        <p className="text-sm text-muted-foreground mt-2">{message}</p>
      </div>
    </div>
  );
}
