"use client";

/**
 * One order, one mandate — the same row on the client page and on NSE Orders:
 * what it is, where it stands (steps), who has to act, ONE labelled button for
 * the next thing to do, and everything else behind "⋯".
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
import { ActionMenu, JourneyBar, KIND_LABEL, isPlan, rupees, type MenuAction } from "./nse-ui";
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

  return (
    <li className="px-4 py-3.5 text-sm sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-72">
          {client && (
            <Link href={`/dashboard/investors/${client.id}#nse`} className="link font-medium">
              {client.name}
            </Link>
          )}
          <div className={client ? "" : "font-medium"}>
            {KIND_LABEL[o.kind] ?? o.kind} · {o.schemeName ?? o.schemeCode}
            {o.toSchemeName ? ` → ${o.toSchemeName}` : ""}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">{meta.join(" · ")}</div>
        </div>
        <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:shrink-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:block sm:text-right">
            <div className="font-medium tabular-nums">
              {orderAmount(o)}
              {plan && o.frequency && <span className="font-normal text-muted-foreground"> {o.frequency.toLowerCase()}</span>}
            </div>
            <Badge tone={j.tone}>{j.label}</Badge>
          </div>
          {act && <ActionMenu label={`More for ${KIND_LABEL[o.kind] ?? "order"} ${o.exchangeRef ?? ""}`} items={menu} />}
        </div>
      </div>
      {!j.closed && !running && (
        <div className="mt-2.5">
          <JourneyBar steps={j.steps} />
        </div>
      )}
      {(j.hint || primary) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          {primary && (
            <Button size="sm" loading={busy} icon={primary.icon} onClick={primary.run}>
              {primary.label}
            </Button>
          )}
          {j.hint && <span className={`text-xs ${j.tone === "danger" ? "text-destructive" : "text-muted-foreground"}`}>{j.hint}</span>}
        </div>
      )}
      <OrderProgress o={o} basketSize={basketSize} />
    </li>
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

export function MandateRowItem({ m, act, client, onShare, onUpload }: { m: Mandate; act: boolean; client?: ClientRef; onShare: (m: Mandate) => void; onUpload?: () => void }) {
  const e = m.mandateType === "E";
  const s = MANDATE[m.status];
  const waiting = m.status === "pending" ? (e ? "The client approves it on NSE's link; the bank then takes about 5 working days." : "Send NSE the signed form. The bank takes about 20 working days.") : null;
  return (
    <li className="px-4 py-3 text-sm sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0 flex-1 basis-64">
          {client && (
            <Link href={`/dashboard/investors/${client.id}#nse`} className="link font-medium">
              {client.name}
            </Link>
          )}
          <div className={client ? "" : "font-medium"}>
            {m.bankName ?? m.ifsc ?? "Bank"} <span className="font-mono font-normal">{m.accountMasked}</span>
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {[m.mandateId ? `Mandate ${m.mandateId}` : null, e ? "e-NACH" : "Paper", m.endDate ? `until ${formatDate(m.endDate)}` : null].filter(Boolean).join(" · ")}
          </div>
        </div>
        <div className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 sm:block sm:w-auto sm:shrink-0 sm:text-right">
          <div className="tabular-nums">
            <span className="text-muted-foreground">up to</span> <span className="font-medium">{rupees(m.amount)}</span>
          </div>
          <Badge tone={s.tone}>{s.label}</Badge>
        </div>
      </div>
      {(waiting || (m.remark && m.status !== "approved")) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          {act && m.status === "pending" && e && (
            <Button size="sm" icon={<Send className="size-4" aria-hidden />} onClick={() => onShare(m)}>
              Send link
            </Button>
          )}
          {act && m.status === "pending" && !e && onUpload && (
            <Button size="sm" icon={<FileUp className="size-4" aria-hidden />} onClick={onUpload}>
              Send signed form
            </Button>
          )}
          <span className="text-xs text-muted-foreground">{m.status === "pending" ? waiting : m.remark}</span>
        </div>
      )}
    </li>
  );
}
