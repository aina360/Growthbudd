import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { InlineEmpty } from "@/components/common/EmptyState";
import { formatDate, humanise } from "@/lib/format";
import { forViewed } from "@/lib/client-portal/context";
import { loadRequests } from "@/lib/client-portal/data";
import { PageTitle } from "@/components/client-portal/bits";
import { NewRequestForm } from "@/components/client-portal/ClientForms";

export const dynamic = "force-dynamic";

const TONE: Record<string, "success" | "warning" | "info" | "neutral" | "danger"> = {
  resolved: "success", closed: "neutral", waiting_customer: "warning", escalated: "danger", in_progress: "info", open: "info",
};
const STATUS: Record<string, string> = { waiting_customer: "Waiting for you", in_progress: "In progress" };

export default async function ClientRequests() {
  const requests = await forViewed((tx, id) => loadRequests(tx, id));
  return (
    <>
      <PageTitle>Requests</PageTitle>
      <Card>
        <CardHeader title="Raise a request" />
        <CardBody><NewRequestForm /></CardBody>
      </Card>
      <Card>
        <CardHeader title="Your requests" />
        <CardBody padded={false}>
          {requests.length === 0 ? <InlineEmpty message="No requests yet." /> : (
            <ul className="divide-y">
              {requests.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium truncate">{r.subject}</div>
                    <div className="text-2xs text-muted-foreground">{[r.ticketNo, humanise(r.type), formatDate(r.createdAt)].filter(Boolean).join(" · ")}</div>
                  </div>
                  <Badge tone={TONE[r.status] ?? "neutral"}>{STATUS[r.status] ?? humanise(r.status)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
      <p className="text-2xs text-muted-foreground">
        Not happy with how a complaint was handled? You may also approach the fund house, SEBI SCORES (scores.sebi.gov.in) or SEBI's SMART ODR (smartodr.in).
      </p>
    </>
  );
}
