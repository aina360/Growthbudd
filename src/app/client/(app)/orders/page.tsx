import Link from "next/link";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { InlineEmpty } from "@/components/common/EmptyState";
import { buttonClass } from "@/components/ui/button-class";
import { formatDate } from "@/lib/format";
import { forViewed } from "@/lib/client-portal/context";
import { mayEditFor } from "@/lib/client-portal/core";
import { loadClientNse, type ClientNseOrder } from "@/lib/client-portal/nse";
import { CLIENT_NSE_KIND_LABEL, type ClientNseKind } from "@/lib/client-portal/nse-core";
import { PageTitle } from "@/components/client-portal/bits";
import { OrderAction } from "@/components/client-portal/ClientNseOrders";
import { JourneyBar } from "@/components/nse/nse-ui";

const rupees = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { purchase: "Invest", redemption: "Withdraw", xsip: "SIP", switch: "Switch", stp: "STP", swp: "SWP" };

function what(o: ClientNseOrder): string {
  if (o.allUnits) return "All units";
  if (o.units) return `${o.units.toLocaleString("en-IN")} units`;
  return o.amount != null ? `${rupees(o.amount)}${o.kind === "xsip" ? " a month" : ""}` : "—";
}

function after(o: ClientNseOrder): string | null {
  if (o.kind === "xsip" && o.view.tone === "success")
    return [o.nextDueDate ? `Next ${formatDate(o.nextDueDate)}` : null, o.instalmentsPaid != null ? `${o.instalmentsPaid} paid` : null].filter(Boolean).join(" · ") || null;
  if (o.kind === "purchase" && o.allottedUnits) return `${o.allottedUnits.toLocaleString("en-IN", { maximumFractionDigits: 3 })} units allotted`;
  if (o.kind === "redemption" && o.payoutOn) return `${o.payoutAmount ? rupees(o.payoutAmount) : "Money"} paid to your bank on ${formatDate(o.payoutOn)}`;
  return null;
}

/** The client's orders through NSE, the ones waiting for them first, and — when the firm allows — placing one. */
export default async function ClientOrders() {
  const d = await forViewed(async (tx, id, ctx) => {
    const self = ctx.session.members.find((m) => m.id === ctx.session.investorId);
    return loadClientNse(tx, ctx.session.tenantId, id, mayEditFor(ctx.session.investorId, ctx.session.viewing, self), ctx.firm.name);
  });
  const waiting = d.orders.filter((o) => o.view.action);
  const rest = d.orders.filter((o) => !o.view.action);
  const canPlace = d.open && d.hasUcc && d.mayAct;

  return (
    <>
      <PageTitle>Orders</PageTitle>

      {canPlace && (
        <div className="flex flex-wrap gap-2">
          {d.settings.kinds.map((k: ClientNseKind, i) => (
            <Link key={k} href={`/client/orders/new?kind=${k}`} className={buttonClass(i === 0 ? "primary" : "secondary", "md")}>
              {CLIENT_NSE_KIND_LABEL[k]}
            </Link>
          ))}
        </div>
      )}
      {d.open && d.mayAct && !d.hasUcc && (
        <p className="text-sm text-muted-foreground">Your account is not set up with NSE yet. Please ask your relationship manager.</p>
      )}

      {waiting.length > 0 && (
        <Card className="border-warning/50">
          <CardHeader title="Waiting for you" />
          <CardBody padded={false}>
            <ul className="divide-y">
              {waiting.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{KIND[o.kind] ?? o.kind} · {o.schemeName}</div>
                    <div className="text-2xs text-muted-foreground">{[what(o), o.view.label].join(" · ")}</div>
                    {o.steps.length > 0 && <div className="mt-2"><JourneyBar steps={o.steps} /></div>}
                  </div>
                  {d.mayAct && <OrderAction orderId={o.id} action={o.view.action!} amount={o.amount ?? 0} mandates={d.mandates} />}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader title="Your orders through NSE" />
        <CardBody padded={false}>
          {rest.length === 0 ? (
            <InlineEmpty message={waiting.length ? "Nothing else yet." : "No orders through NSE yet."} />
          ) : (
            <ul className="divide-y">
              {rest.map((o) => (
                <li key={o.id} className="flex items-start justify-between gap-3 px-5 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{KIND[o.kind] ?? o.kind} · {o.schemeName}</div>
                    <div className="text-2xs text-muted-foreground">
                      {[what(o), o.placedAt ? formatDate(o.placedAt) : null, o.byClient ? "placed by you" : null, after(o)].filter(Boolean).join(" · ")}
                    </div>
                    {o.steps.length > 0 && <div className="mt-2"><JourneyBar steps={o.steps} /></div>}
                  </div>
                  <Badge tone={o.view.tone}>{o.view.label}</Badge>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </>
  );
}
