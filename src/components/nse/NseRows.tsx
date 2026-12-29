"use client";

/**
 * One order, one mandate — the same row on the client page and on NSE Orders:
 * what it is, where it stands (steps), who has to act, ONE labelled button for
 * the next thing to do, and everything else behind "⋯". Put them in a list
 * with the class nse-list: the row lays itself out by that list's width
 * (globals.css, "NSE orders").
 */

import Link from "next/link";
import type { ReactNode } from "react";
import { Ban, FileUp, IndianRupee, Pause, PencilLine, Play, RefreshCw, Send, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { MENU_ICON } from "@/components/ui/menu-item-class";
import { formatDate } from "@/lib/format";
import { orderJourney } from "@/lib/nse/journey";
import { OrderProgress, type SipChangeMode } from "./NseOrderExtras";
import { ActionMenu, JourneyBar, KIND_LABEL, KindIcon, SchemeName, isPlan, rupees, type MenuAction } from "./nse-ui";
import type { Mandate, Order } from "./nse-types";

export type OrderHandlers = {
  onPay: (o: Order) => void;
  onShare: (o: Order) => void;
  onSipChange: (o: Order, mode: SipChangeMode) => void;
  onCheckPayment: (o: Order) => void;
  onCancel: (o: Order) => void;
  /** Ask NSE where things stand; absent where there is no such button. */
  onCheck?: (o: Order) => void;
};
export type ClientRef = { id: string; name: string };

const MODE: Record<string, string> = { NETBANKING: "net banking", UPI: "UPI", MANDATE: "mandate", NEFT: "NEFT", RTGS: "RTGS", CHEQUE: "cheque" };

export function orderAmount(o: Pick<Order, "allUnits" | "units" | "amount">): string {
  if (o.allUnits) return "All units";
  if (o.units) return `${Number(o.units).toLocaleString("en-IN", { maximumFractionDigits: 4 })} units`;
  return rupees(o.amount);
}

export function OrderRowItem({ o, act, busy, basketSize, client, on }: { o: Order; act: boolean; busy: boolean; basketSize?: number; client?: ClientRef; on: OrderHandlers }) {
  const j = orderJourney(o);
  const plan = isPlan(o.kind);
  const running = plan && o.status === "accepted" && !!o.exchangeRef;
  const live = !!o.exchangeRef && !j.closed && o.status === "placed";
  const paid = o.paymentStatus === "paid";
  const canPay = o.kind === "purchase" && live && !paid && o.paymentStatus !== "requested" && o.paymentStatus !== "pending";

  const primary: { label: string; icon: ReactNode; run: () => void } | null =
    !act || j.action === "none"
      ? null
      : j.action === "pay" && canPay
        ? { label: o.paymentStatus === "failed" ? "Set payment again" : "Set payment", icon: <IndianRupee className="size-4" aria-hidden />, run: () => on.onPay(o) }
        : j.action === "share_link"
          ? { label: "Send link", icon: <Send className="size-4" aria-hidden />, run: () => on.onShare(o) }
          : j.action === "check_payment"
            ? { label: "Check payment", icon: <RefreshCw className="size-4" aria-hidden />, run: () => on.onCheckPayment(o) }
            : j.action === "check" && on.onCheck
              ? { label: "Check status", icon: <RefreshCw className="size-4" aria-hidden />, run: () => on.onCheck!(o) }
              : null;

  const menu: MenuAction[] = [];
  if (act) {
    if (live && j.action !== "share_link" && !paid) menu.push({ label: "Send the client the link", icon: <Send className={MENU_ICON} aria-hidden />, onClick: () => on.onShare(o) });
    if (canPay && j.action !== "pay") menu.push({ label: "Set the payment", icon: <IndianRupee className={MENU_ICON} aria-hidden />, onClick: () => on.onPay(o) });
    if (o.kind === "purchase" && (o.paymentStatus === "requested" || o.paymentStatus === "pending") && j.action !== "check_payment")
      menu.push({ label: "Check the payment", icon: <RefreshCw className={MENU_ICON} aria-hidden />, onClick: () => on.onCheckPayment(o) });
    if (o.kind === "xsip" && running) {
      menu.push({ label: "Change the amount", icon: <PencilLine className={MENU_ICON} aria-hidden />, onClick: () => on.onSipChange(o, "amount") });
      menu.push({ label: "Top up every year", icon: <TrendingUp className={MENU_ICON} aria-hidden />, onClick: () => on.onSipChange(o, "topup") });
      menu.push(
        o.pausedFrom
          ? { label: "Resume the SIP", icon: <Play className={MENU_ICON} aria-hidden />, onClick: () => on.onSipChange(o, "resume") }
          : { label: "Pause two instalments", icon: <Pause className={MENU_ICON} aria-hidden />, onClick: () => on.onSipChange(o, "pause") }
      );
    }
    if (running || (live && !paid)) menu.push({ label: `Cancel ${plan ? `the ${KIND_LABEL[o.kind]}` : "the order"}`, icon: <Ban className="size-4 shrink-0" aria-hidden />, onClick: () => on.onCancel(o), danger: true });
  }

  const by = o.placedVia === "client_login" ? "by the client" : o.placedByName ? `by ${o.placedByName}` : null;
  const meta = [
    o.exchangeRef ? `NSE no. ${o.exchangeRef}` : null,
    o.folioNo ? `Folio ${o.folioNo}` : null,
    [formatDate(o.placedAt ?? o.createdAt), by].filter(Boolean).join(" "),
    o.paymentMode && o.kind === "purchase" ? `Pays by ${MODE[o.paymentMode] ?? o.paymentMode.toLowerCase()}` : null,
    o.linkSentAt && !j.closed && !running ? `Link sent ${formatDate(o.linkSentAt)}` : null,
    o.businessEntryId ? "Business entry drafted" : null,
  ].filter(Boolean);
  const scheme = o.schemeName ?? o.schemeCode ?? "";

  return (
    <li className="nse-row">
      <KindIcon kind={o.kind} />
      <div className="nse-main">
        {client && (
          <Link href={`/dashboard/investors/${client.id}#nse`} className="link font-medium">
            {client.name}
          </Link>
        )}
        <div className={client ? "" : "font-medium"}>
          <span className="font-normal text-muted-foreground">{KIND_LABEL[o.kind] ?? o.kind}</span> <SchemeName name={scheme} />
          {o.toSchemeName && (
            <>
              {" → "}
              <SchemeName name={o.toSchemeName} />
            </>
          )}
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">{meta.join(" · ")}</div>
      </div>
      <div className="nse-money">
        <div className="text-base font-semibold tabular-nums">
          {orderAmount(o)}
          {plan && o.frequency && <span className="text-xs font-normal text-muted-foreground"> {o.frequency.toLowerCase()}</span>}
        </div>
        <Badge tone={j.tone}>{j.label}</Badge>
      </div>
      {running ? (
        <PlanProgress o={o} />
      ) : (
        !j.closed && (
          <div className="nse-track">
            <JourneyBar steps={j.steps} />
          </div>
        )
      )}
      <div className="nse-hint empty:hidden">
        {j.hint && <div className={`text-xs ${j.tone === "danger" ? "text-destructive" : "text-muted-foreground"}`}>{j.hint}</div>}
        <OrderProgress o={o} basketSize={basketSize} />
      </div>
      {primary && (
        <div className="nse-act">
          <Button size="sm" loading={busy} icon={primary.icon} onClick={primary.run}>
            {primary.label}
          </Button>
        </div>
      )}
      {act && menu.length > 0 && (
        <div className="nse-menu">
          <ActionMenu label={`More for ${KIND_LABEL[o.kind] ?? "order"} ${o.exchangeRef ?? ""}`} items={menu} />
        </div>
      )}
    </li>
  );
}

/** A running SIP: how far along it is and when the next instalment falls due. */
function PlanProgress({ o }: { o: Order }) {
  const next = o.nextDueDate && !o.pausedFrom ? `Next ${formatDate(o.nextDueDate)}` : null;
  if (o.instalmentsPaid == null && !next) return null;
  const share = o.instalmentsPaid != null && o.installments ? Math.min(100, (o.instalmentsPaid / o.installments) * 100) : null;
  return (
    <div className="nse-track text-xs">
      {o.instalmentsPaid != null && (
        <div className="tabular-nums">
          {o.instalmentsPaid}
          {o.installments ? ` of ${o.installments}` : ""} paid
        </div>
      )}
      {share != null && (
        <div className="dash-bar dash-bar-thin my-1.5" aria-hidden>
          <span style={{ width: `${Math.max(2, share)}%` }} />
        </div>
      )}
      {next && <div className="text-muted-foreground">{next}</div>}
    </div>
  );
}

const MANDATE: Record<Mandate["status"], { label: string; tone: "success" | "warning" | "danger" | "neutral" | "info" }> = {
  approved: { label: "Approved", tone: "success" },
  pending: { label: "Waiting", tone: "warning" },
  failed: { label: "Not registered", tone: "danger" },
  rejected: { label: "Rejected", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  submitting: { label: "Checking with NSE", tone: "info" },
  unknown: { label: "Checking with NSE", tone: "info" },
};

/** What a waiting mandate needs, and its button. */
function mandateNext(m: Mandate, act: boolean, onShare: (m: Mandate) => void, onUpload?: () => void): { hint: string | null; button: ReactNode } {
  if (m.status !== "pending") return { hint: m.status !== "approved" ? m.remark : null, button: null };
  if (m.mandateType === "E")
    return {
      hint: "The client approves it on NSE's link; the bank then takes about 5 working days.",
      button: act && (
        <Button size="sm" icon={<Send className="size-4" aria-hidden />} onClick={() => onShare(m)}>
          Send link
        </Button>
      ),
    };
  return {
    hint: "Send NSE the signed form. The bank takes about 20 working days.",
    button: act && onUpload && (
      <Button size="sm" icon={<FileUp className="size-4" aria-hidden />} onClick={onUpload}>
        Send signed form
      </Button>
    ),
  };
}
const mandateMeta = (m: Mandate) => [m.mandateId ? `Mandate ${m.mandateId}` : null, m.mandateType === "E" ? "e-NACH" : "Paper", m.endDate ? `until ${formatDate(m.endDate)}` : null].filter(Boolean).join(" · ");

type MandateProps = { m: Mandate; act: boolean; onShare: (m: Mandate) => void; onUpload?: () => void };

/** One mandate in the firm's list. */
export function MandateRowItem({ m, act, client, onShare, onUpload }: MandateProps & { client: ClientRef }) {
  const next = mandateNext(m, act, onShare, onUpload);
  return (
    <li className="nse-row">
      <KindIcon kind="mandate" />
      <div className="nse-main">
        <Link href={`/dashboard/investors/${client.id}#nse`} className="link font-medium">
          {client.name}
        </Link>
        <div>
          {m.bankName ?? m.ifsc ?? "Bank"} <span className="font-mono">{m.accountMasked}</span>
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">{mandateMeta(m)}</div>
      </div>
      <div className="nse-money">
        <div className="tabular-nums">
          <span className="text-xs text-muted-foreground">up to</span> <span className="text-base font-semibold">{rupees(m.amount)}</span>
        </div>
        <Badge tone={MANDATE[m.status].tone}>{MANDATE[m.status].label}</Badge>
      </div>
      {next.hint && <div className="nse-hint text-xs text-muted-foreground">{next.hint}</div>}
      {next.button && <div className="nse-act">{next.button}</div>}
    </li>
  );
}

/** One mandate on the client's card: the bank, the limit, and what it waits for. */
export function MandateTile({ m, act, onShare, onUpload }: MandateProps) {
  const next = mandateNext(m, act, onShare, onUpload);
  return (
    <li className="flex flex-col gap-3 rounded-lg border p-4 text-sm">
      <div className="flex items-start gap-3">
        <KindIcon kind="mandate" />
        <div className="min-w-0 flex-1">
          <div className="font-medium">{m.bankName ?? m.ifsc ?? "Bank"}</div>
          <div className="font-mono text-xs text-muted-foreground">{m.accountMasked}</div>
        </div>
        <Badge tone={MANDATE[m.status].tone}>{MANDATE[m.status].label}</Badge>
      </div>
      <div>
        <div className="tabular-nums">
          <span className="text-xs text-muted-foreground">up to</span> <span className="text-base font-semibold">{rupees(m.amount)}</span>
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">{mandateMeta(m)}</div>
      </div>
      {next.hint && <p className="text-xs text-muted-foreground">{next.hint}</p>}
      {next.button && <div>{next.button}</div>}
    </li>
  );
}
