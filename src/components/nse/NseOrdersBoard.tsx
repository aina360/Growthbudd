"use client";

/** The NSE Orders page: tabs with counts, search, and the same rows and dialogs as the client page. */

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { orderJourney } from "@/lib/nse/journey";
import { SipChangeDialog, FormsDialog, type SipChangeMode } from "./NseOrderExtras";
import { PayDialog } from "./NseDialogs";
import { MandateRowItem, OrderRowItem, type OrderHandlers } from "./NseRows";
import { KIND_LABEL, ShareDialog, post, useOrderActions, type ShareTarget } from "./nse-ui";
import type { Mandate, Order, PanelData } from "./nse-types";

type Client = { clientId: string; clientName: string; canAct: boolean };
export type BoardOrder = Order & Client;
export type BoardMandate = Mandate & Client;
type View = "waiting" | "sips" | "problems" | "mandates" | "all";

const TABS: Array<[View, string]> = [["waiting", "In progress"], ["sips", "Running plans"], ["problems", "Rejected"], ["mandates", "Mandates"], ["all", "All orders"]];
const EMPTY: Record<View, string> = {
  waiting: "Nothing is waiting. New orders appear here until they are done.",
  sips: "No SIP, STP or SWP is running on NSE.",
  problems: "NSE has rejected nothing in the last 30 days.",
  mandates: "No mandates yet.",
  all: "No orders yet.",
};
const GROUPS: Array<["firm" | "client" | "nse", string]> = [["firm", "You need to act"], ["client", "Waiting for the client"], ["nse", "With NSE"]];

export function NseOrdersBoard({ view, q, kind, counts, orders, mandates, cut }: { view: View; q: string; kind: string; counts: Record<View, number>; orders: BoardOrder[]; mandates: BoardMandate[]; cut: number | null }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [text, setText] = useState(q);
  const typing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sharing, setSharing] = useState<ShareTarget | null>(null);
  const [sipChange, setSipChange] = useState<{ order: Order; mode: SipChangeMode } | null>(null);
  const [client, setClient] = useState<{ id: string; pay?: Order; forms?: boolean; data: PanelData } | null>(null);
  const [checking, setChecking] = useState<string | null>(null);

  const reload = async () => router.refresh();
  const actions = useOrderActions(reload);

  function go(p: { view?: View; q?: string; kind?: string }) {
    const n = { view, q: text, kind, ...p };
    const sp = new URLSearchParams();
    if (n.view !== "waiting") sp.set("view", n.view);
    if (n.q.trim()) sp.set("q", n.q.trim());
    if (n.kind) sp.set("kind", n.kind);
    start(() => router.push(`/dashboard/nse-orders${sp.size ? `?${sp}` : ""}`, { scroll: false }));
  }
  function search(v: string) {
    setText(v);
    if (typing.current) clearTimeout(typing.current);
    typing.current = setTimeout(() => go({ q: v }), 350);
  }

  /** Paying and uploading need the client's mandates and past forms: read them when asked for. */
  async function openClient(investorId: string, rowId: string, what: { pay?: Order; forms?: boolean }) {
    setChecking(rowId);
    const res = await fetch(`/api/investors/${investorId}/nse`, { cache: "no-store" }).catch(() => null);
    setChecking(null);
    if (!res?.ok) return void toast.error("Could not read this client's NSE account. Try again.");
    setClient({ id: investorId, ...what, data: await res.json() });
  }
  async function check(o: BoardOrder) {
    setChecking(o.id);
    const { ok, j } = await post(`/api/investors/${o.clientId}/nse`, { action: "refresh" });
    setChecking(null);
    if (!ok) return void toast.error(j.error ?? "Could not check with NSE");
    toast.success(j.orders?.changed ? "Updated from NSE" : "No change on NSE");
    router.refresh();
  }
  const share = (o: Order, name?: string) => setSharing({ url: `/api/nse/orders/${o.id}`, what: [name, `${KIND_LABEL[o.kind]} · ${o.schemeName ?? o.schemeCode}`].filter(Boolean).join(" · ") });

  const handlers = (o: BoardOrder): OrderHandlers => ({
    onPay: () => void openClient(o.clientId, o.id, { pay: o }),
    onShare: () => share(o, o.clientName),
    onSipChange: (order, mode) => setSipChange({ order, mode }),
    onCheckPayment: (x) => void actions.checkPayment(x),
    onCancel: (x) => void actions.cancel(x),
    onCheck: () => void check(o),
  });
  const basket = new Map<string, number>();
  for (const o of orders) if (o.basketRef) basket.set(o.basketRef, (basket.get(o.basketRef) ?? 0) + 1);
  const row = (o: BoardOrder) => (
    <OrderRowItem
      key={o.id}
      o={o}
      act={o.canAct}
      busy={actions.busy === o.id || checking === o.id}
      basketSize={o.basketRef ? basket.get(o.basketRef) : undefined}
      client={{ id: o.clientId, name: o.clientName }}
      on={handlers(o)}
    />
  );

  const groups = view === "waiting" ? GROUPS.map(([k, label]) => ({ k, label, rows: orders.filter((o) => (orderJourney(o).waitingOn ?? "nse") === k) })).filter((g) => g.rows.length) : [];
  const nothing = view === "mandates" ? !mandates.length : !orders.length;
  const filtered = !!q || !!kind;

  return (
    <div className="space-y-4" aria-busy={pending}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="dash-seg max-w-full overflow-x-auto" aria-label="View">
          {TABS.map(([k, label]) => (
            <button key={k} type="button" aria-current={view === k ? "page" : undefined} onClick={() => go({ view: k })} className="whitespace-nowrap">
              {label} <span className="tabular-nums text-muted-foreground">{counts[k].toLocaleString("en-IN")}</span>
            </button>
          ))}
        </nav>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input type="search" className="input-base w-full pl-9" aria-label="Search client, UCC, scheme or NSE number" placeholder="Client, UCC, scheme, NSE no." value={text} onChange={(e) => search(e.target.value)} />
          </div>
          {view !== "mandates" && (
            <select className="input-base w-auto" aria-label="Order type" value={kind} onChange={(e) => go({ kind: e.target.value })}>
              <option value="">Every type</option>
              {Object.entries(KIND_LABEL).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          )}
          {filtered && (
            <Button
              size="sm"
              variant="ghost"
              icon={<X className="size-4" aria-hidden />}
              onClick={() => {
                setText("");
                go({ q: "", kind: "" });
              }}
            >
              Clear
            </Button>
          )}
        </div>
      </div>

      <div className={`space-y-4 transition-opacity ${pending ? "opacity-60" : ""}`}>
        {nothing ? (
          <div className="card-surface p-5">
            <p className="dash-empty">{filtered ? "Nothing here matches the search." : EMPTY[view]}</p>
          </div>
        ) : view === "mandates" ? (
          <ul className="card-surface divide-y overflow-hidden">
            {mandates.map((m) => (
              <MandateRowItem
                key={m.id}
                m={m}
                act={m.canAct}
                client={{ id: m.clientId, name: m.clientName }}
                onShare={() => setSharing({ url: `/api/nse/mandates/${m.id}`, what: `${m.clientName} · Mandate ${m.mandateId}` })}
                onUpload={() => void openClient(m.clientId, m.id, { forms: true })}
              />
            ))}
          </ul>
        ) : view === "waiting" ? (
          groups.map((g) => (
            <section key={g.k} className="card-surface overflow-hidden">
              <h2 className="flex items-center gap-2 border-b px-4 py-3 text-sm font-medium sm:px-5">
                {g.label} <span className="tabular-nums text-muted-foreground">{g.rows.length}</span>
              </h2>
              <ul className="divide-y">{g.rows.map(row)}</ul>
            </section>
          ))
        ) : (
          <ul className="card-surface divide-y overflow-hidden">{orders.map(row)}</ul>
        )}
        {cut && <p className="text-xs text-muted-foreground">Showing the newest {cut}. Search to find an older one.</p>}
      </div>

      {client?.pay && (
        <PayDialog
          investorId={client.id}
          orders={[client.pay]}
          others={client.data.orders.filter((o) => o.id !== client.pay!.id && o.kind === "purchase" && !!o.exchangeRef && o.status === "placed" && (!o.paymentStatus || o.paymentStatus === "failed"))}
          mandates={client.data.mandates.filter((m) => m.status === "approved" && m.mandateId)}
          onClose={() => setClient(null)}
          onSaved={reload}
          onLink={(o) => share(o)}
        />
      )}
      {client?.forms && <FormsDialog investorId={client.id} pan={client.data.pan} mandates={client.data.mandates} documents={client.data.documents ?? []} onClose={() => setClient(null)} onSaved={reload} />}
      {sipChange && <SipChangeDialog order={sipChange.order} mode={sipChange.mode} onClose={() => setSipChange(null)} onSaved={reload} />}
      {sharing && <ShareDialog target={sharing} onClose={() => setSharing(null)} onDone={reload} />}
    </div>
  );
}
