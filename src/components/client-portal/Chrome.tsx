/**
 * The frame of every client-login page: the firm's mark, the navigation and
 * the footer AMFI asks of a distributor's website and app — the firm's name,
 * "AMFI-registered Mutual Fund Distributor" and its ARN, and the market-risk
 * warning. Never the words adviser, planner or financial plan.
 */
import Link from "next/link";
import { privacyNoticePath } from "@/lib/privacy/notice";
import type { ClientFirm } from "@/lib/client-portal/firm";

export function FirmMark({ firm }: { firm: Pick<ClientFirm, "name" | "logoUrl"> }) {
  return (
    <div className="flex items-center gap-3 min-w-0">
      {firm.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={firm.logoUrl} alt="" className="h-9 w-auto max-w-[8rem] object-contain" />
      ) : (
        <div className="grid size-9 place-items-center rounded-md bg-primary text-primary-foreground font-semibold">
          {firm.name.slice(0, 1).toUpperCase()}
        </div>
      )}
      <div className="font-semibold truncate">{firm.name}</div>
    </div>
  );
}

export function RegulatoryFooter({ firm }: { firm: Pick<ClientFirm, "id" | "name" | "legalName" | "arn"> }) {
  return (
    <footer className="border-t bg-card">
      <div className="mx-auto max-w-5xl px-4 py-5 space-y-2 text-2xs text-muted-foreground">
        <p className="font-medium text-foreground">
          {firm.legalName ?? firm.name} · AMFI-registered Mutual Fund Distributor{firm.arn ? ` · ${firm.arn.toUpperCase().startsWith("ARN") ? firm.arn : `ARN-${firm.arn}`}` : ""}
        </p>
        <p>Mutual fund investments are subject to market risks. Read all scheme related documents carefully. Past performance is not a guarantee of future returns.</p>
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <Link href="/client/disclosures" className="hover:underline">Disclosures</Link>
          <Link href={privacyNoticePath(firm.id)} className="hover:underline">Privacy notice</Link>
          <a href="https://scores.sebi.gov.in/" target="_blank" rel="noreferrer" className="hover:underline">SEBI SCORES</a>
          <a href="https://smartodr.in/" target="_blank" rel="noreferrer" className="hover:underline">SMART ODR</a>
        </p>
      </div>
    </footer>
  );
}
