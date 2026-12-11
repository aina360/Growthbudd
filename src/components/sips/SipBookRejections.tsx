/** Bounced SIP instalments at the top of the SIP Book (flag sipBookRejections). */
import Link from "next/link";
import { Card, CardHeader } from "@/components/ui/Card";
import { formatCount, formatDate, formatMoney, humanise } from "@/lib/format";
import { formatINR } from "@/lib/utils";
import { SIP_BOOK_REJECTION_DAYS, type BookRejection } from "@/lib/sip-rejections/book";

const SHOWN = 8;

export function SipBookRejections({ rows }: { rows: BookRejection[] }) {
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return (
    <Card>
      <CardHeader
        title="Rejected instalments"
        subtitle={rows.length
          ? `${formatCount(rows.length)} in the last ${SIP_BOOK_REJECTION_DAYS} days, ${formatMoney(total)}`
          : `None reported by the registrars in the last ${SIP_BOOK_REJECTION_DAYS} days`}
        action={<Link href="/dashboard/sip-rejections" className="text-sm underline">All SIP rejections</Link>}
      />
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="px-4 py-2 text-left">Date</th><th className="py-2 pr-3 text-left">Client</th><th className="py-2 pr-3 text-left">Scheme / folio</th>
                <th className="py-2 pr-3 text-right">Amount</th><th className="py-2 pr-3 text-left">Reason</th><th className="py-2 pr-3 text-left">Follow-up</th><th className="py-2 pr-4 text-left">In SIP Book</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, SHOWN).map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap px-4 py-2 tabular-nums">{formatDate(r.date)}</td>
                  <td className="py-2 pr-3">{r.investorId ? <Link href={`/dashboard/investors/${r.investorId}`} className="hover:underline">{r.client}</Link> : r.client}</td>
                  <td className="py-2 pr-3">{r.scheme ?? "—"}<div className="text-xs text-muted-foreground tabular-nums">{r.folio ?? ""}</div></td>
                  <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{formatINR(r.amount)}</td>
                  <td className="py-2 pr-3">{r.reason ?? "—"}</td>
                  <td className="whitespace-nowrap py-2 pr-3">{humanise(r.recovery)}</td>
                  <td className="whitespace-nowrap py-2 pr-4">{r.sipId ? "Yes" : <span className="text-amber-700">Not in the book</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
