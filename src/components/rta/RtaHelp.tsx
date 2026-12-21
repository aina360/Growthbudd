/**
 * The RTA imports Help tab: every report the CRM reads, by the registrar's
 * code, what it fills and how often to bring it — then how to have the
 * registrar mail it in by itself. Read from report-codes.ts, the same list as
 * the Upload tab's picker.
 */
import Link from "next/link";
import { Download } from "lucide-react";
import { REPORT_CODES, REPORT_GROUPS, registrarLabel } from "@/lib/rta/report-codes";
import { RTA_FILE_TYPE_BY_KIND } from "@/lib/rta/file-types";

const FILLS: Record<string, string> = {
  daily_transaction_feed: "Transactions",
  sip_rejection_report: "SIP rejections",
  redemption_report: "Redemptions",
  nach_mandate_status: "Mandates",
  monthly_brokerage: "Brokerage",
  monthly_sip_book: "SIP book",
  monthly_aum_statement: "Holdings and AUM",
  folio_master_dump: "Clients, folios and holdings",
};

export function RtaHelp() {
  return (
    <div className="space-y-6">
      {REPORT_GROUPS.map((g) => (
        <section key={g.key} className="card-surface overflow-hidden">
          <h2 className="border-b border-border px-4 py-3 font-semibold">{g.label}</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Registrar</th>
                  <th className="py-2 text-left font-medium">Report code</th>
                  <th className="py-2 text-left font-medium">Ask for</th>
                  <th className="py-2 text-left font-medium">Fills</th>
                  <th className="py-2 text-left font-medium">How often</th>
                  <th className="py-2 pr-4 text-left font-medium">Format</th>
                </tr>
              </thead>
              <tbody>
                {REPORT_CODES.filter((r) => r.group === g.key).map((r) => {
                  const sample = RTA_FILE_TYPE_BY_KIND[r.kind]?.sampleFiles?.[r.source];
                  return (
                    <tr key={r.id}>
                      <td className="px-4 py-2 font-medium">{registrarLabel(r.source)}</td>
                      <td className="py-2 tabular-nums">
                        {r.code || "—"}
                        {r.approx && <span className="ml-1 text-xs text-muted-foreground" title="Not yet confirmed on a real file">(approx)</span>}
                      </td>
                      <td className="py-2">{r.ask.replace(/^[^—]*— /, "")}</td>
                      <td className="py-2">{FILLS[r.kind] ?? r.kind}</td>
                      <td className="py-2">{r.frequency}</td>
                      <td className="py-2 pr-4">
                        {r.formats}
                        {sample && (
                          <a href={sample} download className="ml-2 inline-flex items-center gap-1 text-primary hover:underline">
                            <Download className="size-3.5" /> Sample
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      <section className="card-surface p-4">
        <h2 className="font-semibold">Import files automatically by mail</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">
          <li>
            In <span className="font-medium">Settings → Integrations → RTA mailback</span>, copy your firm&apos;s forwarding address and
            add the mailbox the registrar writes to.
          </li>
          <li>
            <span className="font-medium">CAMS</span>: on the CAMS distributor site (MFDEx / CAMS Online), subscribe each report above to
            that mailbox — daily for transactions, monthly for the rest.
          </li>
          <li>
            <span className="font-medium">KFintech</span>: on the KFintech distributor site, set up the email subscription (the MFSD3xx
            codes) for the same reports.
          </li>
          <li>Forward those mails to the CRM address, or have your mail server forward them, and save each registrar&apos;s ZIP password.</li>
          <li>
            Each file then imports by itself and shows in <Link href="/dashboard/rta-imports?tab=history" className="text-primary hover:underline">Import history</Link> as
            &quot;Auto (mail)&quot;, with the mail&apos;s time and reference number.
          </li>
        </ol>
      </section>
    </div>
  );
}
