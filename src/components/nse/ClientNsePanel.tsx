"use client";

/**
 * "NSE MF Invest" on the client page. Reads top to bottom as the work goes:
 * place an order (one button per kind, straight to its form) → is the client
 * allowed to transact → their mandates → their orders, the ones needing
 * someone first. Everything else is under More. Hidden while the firm has not
 * switched NSE orders on and the client has nothing on NSE; the #nse anchor is
 * always there, so a link to it opens this tab before the data has arrived.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRightLeft, Check, CircleDashed, Clock, Download, FileUp, Landmark, Link2, Plus, RefreshCw, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { useToast } from "@/components/ui/Toast";
import { MENU_ICON } from "@/components/ui/menu-item-class";
import { formatRelative } from "@/lib/utils";
import { orderJourney } from "@/lib/nse/journey";
import { readiness, type ReadyItem } from "@/lib/nse/readiness-core";
import { UccRegisterDialog } from "./UccRegisterDialog";
import { FormsDialog, SipChangeDialog, type SipChangeMode } from "./NseOrderExtras";
import { MandateDialog, PayDialog, UccDialog } from "./NseDialogs";
import { NseOrderDialog } from "./NseOrderDialog";
import { MandateTile, OrderRowItem, type OrderHandlers } from "./NseRows";
import { ActionMenu, KIND_LABEL, KindIcon, ShareDialog, isPlan, post, useOrderActions, type MenuAction, type ShareTarget } from "./nse-ui";
import type { Mandate, Order, OrderKind, PanelData } from "./nse-types";

const FEW = 6;
const KINDS: OrderKind[] = ["purchase", "xsip", "redemption", "switch", "stp", "swp"];
const DAY = 86_400_000;

function ReadyMark({ state }: { state: ReadyItem["state"] }) {
  if (state === "done") return <Check className="size-4 shrink-0 text-success" aria-hidden />;
  if (state === "problem") return <AlertTriangle className="size-4 shrink-0 text-destructive" aria-hidden />;
  if (state === "todo") return <Clock className="size-4 shrink-0 text-warning" aria-hidden />;
  return <CircleDashed className="size-4 shrink-0 text-muted-foreground" aria-hidden />;
}

export function ClientNsePanel({ investorId }: { investorId: string }) {
  const toast = useToast();
  const [data, setData] = useState<PanelData | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [startKind, setStartKind] = useState<OrderKind>("purchase");
  const [open, setOpen] = useState<"order" | "mandate" | "ucc" | "register" | "forms" | null>(null);
  const [paying, setPaying] = useState<{ orders: Order[]; fresh: boolean } | null>(null);
  const [sharing, setSharing] = useState<ShareTarget | null>(null);
  const [sipChange, setSipChange] = useState<{ order: Order; mode: SipChangeMode } | null>(null);
  const [show, setShow] = useState<"open" | "plans" | "all">("open");
  const [more, setMore] = useState(false);

  const url = `/api/investors/${investorId}/nse`;
  const load = useCallback(async () => {
    const res = await fetch(url, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return setFailed(res?.status !== 403 && res?.status !== 404);
    setFailed(false);
    setData(await res.json());
  }, [url]);
  useEffect(() => {
    void load();
  }, [load]);

  // Opened from a link to this section: it was empty when the page scrolled to it.
  const ready = !!data;
  useEffect(() => {
    if (ready && window.location.hash === "#nse") document.getElementById("nse")?.scrollIntoView({ block: "start" });
  }, [ready]);

  const ask = useCallback(
    async (action: string) => {
      setBusy(action);
      const r = await post(url, { action });
      if (r.ok) await load();
      setBusy(null);
      return r;
    },
    [url, load]
  );

  // Once per browser session for a linked client: their mandates on NSE, and whether NSE lets them transact.
  const auto = useRef(false);
  useEffect(() => {
    if (!data || auto.current || !data.ucc || !data.canAct || !data.enabled) return;
    auto.current = true;
    const key = `nse-client:${investorId}:${data.ucc}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      /* private mode: ask anyway */
    }
    const stale = !data.readiness || Date.now() - new Date(data.readiness.checkedAt).getTime() > DAY;
    void (async () => {
      if (stale) await ask("check_client");
      await ask("import_mandates");
    })();
  }, [data, investorId, ask]);

  const actions = useOrderActions(load);

  if (failed && !data)
    return (
      <section id="nse" className="card-surface scroll-mt-32 p-5">
        <h2 className="section-title">NSE MF Invest</h2>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
          <span>This section could not be loaded.</span>
          <Button size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      </section>
    );
  if (!data || (!data.enabled && !data.orders.length && !data.mandates.length)) return <div id="nse" className="scroll-mt-32" />;

  const act = data.canAct && data.enabled;
  const journeys = new Map(data.orders.map((o) => [o.id, orderJourney(o)]));
  const isOpen = (o: Order) => !journeys.get(o.id)!.closed && !(isPlan(o.kind) && o.status === "accepted");
  const running = (o: Order) => isPlan(o.kind) && o.status === "accepted";
  const openOrders = data.orders.filter(isOpen);
  const plans = data.orders.filter(running);
  const tab = show === "open" && !openOrders.length ? (plans.length ? "plans" : "all") : show === "plans" && !plans.length ? "all" : show;
  // Needs the firm or the client first, then what is with NSE.
  const rank = (o: Order) => ({ firm: 0, client: 1, nse: 2 })[journeys.get(o.id)!.waitingOn ?? "nse"];
  const listed = tab === "open" ? [...openOrders].sort((a, b) => rank(a) - rank(b)) : tab === "plans" ? plans : data.orders;
  const shown = more ? listed : listed.slice(0, FEW);

  const approved = data.mandates.filter((m) => m.status === "approved" && m.mandateId);
  const usable = data.mandates.filter((m) => (m.status === "approved" || m.status === "pending") && m.mandateId).sort((a, b) => Number(b.status === "approved") - Number(a.status === "approved"));
  const liveMandates = data.mandates.filter((m) => m.status !== "cancelled" && m.status !== "failed" && m.status !== "rejected");
  const mandatesShown = liveMandates.length ? liveMandates : data.mandates.slice(0, 1);
  const unpaid = data.orders.filter((o) => o.kind === "purchase" && !!o.exchangeRef && o.status === "placed" && (!o.paymentStatus || o.paymentStatus === "failed"));
  const basket = new Map<string, number>();
  for (const o of data.orders) if (o.basketRef) basket.set(o.basketRef, (basket.get(o.basketRef) ?? 0) + 1);

  const checks = data.readiness ? readiness(data.readiness.facts) : null;
  const pendingChecks = checks?.filter((c) => c.state === "todo" || c.state === "problem") ?? [];
  const allGood = !!checks && checks.every((c) => c.state === "done");

  const shareOrder = (o: Order) => setSharing({ url: `/api/nse/orders/${o.id}`, what: `${KIND_LABEL[o.kind]} · ${o.schemeName ?? o.schemeCode}` });
  const shareMandate = (m: Mandate) => setSharing({ url: `/api/nse/mandates/${m.id}`, what: `Mandate ${m.mandateId} · ${m.bankName ?? ""} ${m.accountMasked ?? ""}`.trim() });

  async function refresh() {
    const { ok, j } = await ask("refresh");
    if (!ok) toast.error(j.error ?? "Could not check with NSE");
    else toast.success(j.orders?.changed || j.mandates?.changed || j.imported?.added ? "Updated from NSE" : "No change on NSE");
  }
  async function fetchMandates() {
    const { ok, j } = await ask("import_mandates");
    if (!ok) return toast.error(j.error ?? "Could not read the mandates from NSE");
    toast.success(j.imported?.found ? `${j.imported.found} mandate${j.imported.found === 1 ? "" : "s"} on NSE, ${j.imported.added} new` : "NSE has no mandates for this UCC");
  }
  async function checkClient() {
    const { ok, j } = await ask("check_client");
    if (!ok) toast.error(j.error ?? "Could not check with NSE");
  }
  async function resendUcc() {
    const { ok, j } = await ask("resend_ucc");
    if (ok) toast.success("NSE has sent the client its link again.");
    else toast.error(j.error ?? "NSE did not resend it");
  }

  const on: OrderHandlers = {
    onPay: (o) => setPaying({ orders: [o], fresh: false }),
    onShare: shareOrder,
    onSipChange: (order, mode) => setSipChange({ order, mode }),
    onCheckPayment: (o) => void actions.checkPayment(o),
    onCancel: (o) => void actions.cancel(o),
    onCheck: () => void refresh(),
  };
  const menu: MenuAction[] = !act
    ? []
    : data.ucc
      ? [
          { label: "Set up a mandate", icon: <Landmark className={MENU_ICON} aria-hidden />, onClick: () => setOpen("mandate") },
          { label: "Fetch mandates from NSE", icon: <Download className={MENU_ICON} aria-hidden />, onClick: () => void fetchMandates() },
          { label: "Send a signed form", icon: <FileUp className={MENU_ICON} aria-hidden />, onClick: () => setOpen("forms") },
          { label: "Change the UCC", icon: <Link2 className={MENU_ICON} aria-hidden />, onClick: () => setOpen("ucc") },
        ]
      : [];
  const seg: Array<["open" | "plans" | "all", string, number]> = [["open", "In progress", openOrders.length], ["plans", "Running plans", plans.length], ["all", "All", data.orders.length]];

  return (
    <section id="nse" className="nse-list card-surface scroll-mt-32 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-5 sm:pt-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="section-title flex items-center gap-2">
            <ArrowRightLeft className="size-4 text-muted-foreground" aria-hidden /> NSE MF Invest
          </h2>
          {data.ucc && (
            <span className="text-sm text-muted-foreground">
              UCC <span className="font-mono text-foreground">{data.ucc}</span>
            </span>
          )}
          {allGood && <Badge tone="success">Ready to transact</Badge>}
          {data.env === "uat" && <Badge tone="info" raw>UAT</Badge>}
        </div>
        {act && data.ucc && (
          <div className="ml-auto flex items-center gap-1.5">
            <Button size="sm" variant="ghost" loading={busy === "refresh"} onClick={() => void refresh()} icon={<RefreshCw className="size-4" aria-hidden />}>
              Check status
            </Button>
            <ActionMenu label="More NSE actions" items={menu} />
          </div>
        )}
      </div>

      {act && data.ucc ? (
        <div className="nse-quick p-4 sm:px-5" role="group" aria-label="New order on NSE">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setStartKind(k);
                setOpen("order");
              }}
            >
              <KindIcon kind={k} />
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
      ) : (
        <div className="h-4" />
      )}

      {!data.ucc && (
        <div className="flex flex-wrap items-center gap-3 border-t px-4 py-4 sm:px-5 text-sm">
          <span>This client has no NSE account linked.</span>
          {act && (
            <>
              <Button size="sm" variant="primary" onClick={() => setOpen("register")} icon={<UserPlus className="size-4" aria-hidden />}>
                Register on NSE
              </Button>
              <Button size="sm" onClick={() => setOpen("ucc")} icon={<Link2 className="size-4" aria-hidden />}>
                Link an existing UCC
              </Button>
            </>
          )}
        </div>
      )}

      {data.ucc && checks && !allGood && (
        <div className={`border-t px-4 py-4 sm:px-5 text-sm ${pendingChecks.length ? "bg-warning/5" : ""}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium">
              {pendingChecks.length ? "Before NSE accepts orders" : "Account on NSE"}{" "}
              <span className="font-normal tabular-nums text-muted-foreground">
                {checks.filter((c) => c.state === "done").length} of {checks.length} done
              </span>
            </h3>
            {act && (
              <Button size="sm" variant="ghost" loading={busy === "check_client"} onClick={() => void checkClient()}>
                Checked {formatRelative(data.readiness!.checkedAt)} · Check again
              </Button>
            )}
          </div>
          <ul className="mt-2 grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
            {checks.map((c) => (
              <li key={c.key} className="flex items-start gap-2">
                <span className="mt-0.5">
                  <ReadyMark state={c.state} />
                </span>
                <span>
                  <span className={c.state === "done" ? "" : "font-medium"}>{c.label}</span>
                  {c.detail && c.detail !== "Done" && <span className={`block text-xs ${c.state === "problem" ? "text-destructive" : "text-muted-foreground"}`}>{c.detail}</span>}
                  {act && c.state !== "done" && c.key === "auth" && (
                    <Button size="sm" className="mt-1.5" loading={busy === "resend_ucc"} onClick={() => void resendUcc()}>
                      Send the link again
                    </Button>
                  )}
                  {act && c.state === "problem" && c.key === "bank" && (
                    <Button size="sm" className="mt-1.5" onClick={() => setOpen("forms")}>
                      Upload a cheque
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.ucc && (mandatesShown.length > 0 || act) && (
        <div className="border-t">
          <div className="flex items-center justify-between gap-2 px-4 pt-4 sm:px-5">
            <h3 className="text-sm font-medium">Mandates</h3>
            {act && mandatesShown.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setOpen("mandate")} icon={<Plus className="size-4" aria-hidden />}>
                Add
              </Button>
            )}
          </div>
          {mandatesShown.length ? (
            <ul className="grid gap-3 px-4 pb-4 pt-3 sm:grid-cols-2 sm:px-5">
              {mandatesShown.map((m) => (
                <MandateTile key={m.id} m={m} act={act} onShare={shareMandate} onUpload={() => setOpen("forms")} />
              ))}
            </ul>
          ) : (
            <div className="flex flex-wrap items-center gap-3 px-4 pb-4 sm:px-5 pt-1 text-sm text-muted-foreground">
              <span>{busy === "import_mandates" ? "Looking for mandates on NSE…" : "None yet. A SIP needs one."}</span>
              <Button size="sm" onClick={() => setOpen("mandate")}>
                Set up a mandate
              </Button>
            </div>
          )}
        </div>
      )}

      {(data.ucc || data.orders.length > 0) && (
        <div className="border-t">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 sm:px-5">
            <h3 className="text-sm font-medium">Orders</h3>
            {data.orders.length > 0 && (
              <div className="dash-seg" role="group" aria-label="Which orders">
                {seg
                  .filter(([k, , n]) => k === "all" || n > 0)
                  .map(([k, label, n]) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={tab === k}
                      onClick={() => {
                        setShow(k);
                        setMore(false);
                      }}
                    >
                      {label} <span className="tabular-nums text-muted-foreground">{n}</span>
                    </button>
                  ))}
              </div>
            )}
          </div>
          {data.orders.length === 0 ? (
            <p className="px-4 pb-4 sm:px-5 pt-1 text-sm text-muted-foreground">No orders yet.</p>
          ) : (
            <ul className="mt-2 divide-y">
              {shown.map((o) => (
                <OrderRowItem key={o.id} o={o} act={act} busy={actions.busy === o.id} basketSize={o.basketRef ? basket.get(o.basketRef) : undefined} on={on} />
              ))}
            </ul>
          )}
          {listed.length > FEW && (
            <div className="border-t px-4 py-2 sm:px-5">
              <Button size="sm" variant="ghost" onClick={() => setMore((x) => !x)}>
                {more ? "Show fewer" : `Show all ${listed.length}`}
              </Button>
            </div>
          )}
        </div>
      )}

      {open === "register" && <UccRegisterDialog investorId={investorId} onClose={() => setOpen(null)} onSaved={load} />}
      {open === "ucc" && <UccDialog investorId={investorId} current={data.ucc} onClose={() => setOpen(null)} onSaved={load} />}
      {open === "forms" && <FormsDialog investorId={investorId} pan={data.pan} mandates={data.mandates} documents={data.documents ?? []} onClose={() => setOpen(null)} onSaved={load} />}
      {open === "mandate" && (
        <MandateDialog
          investorId={investorId}
          onClose={() => setOpen(null)}
          onSaved={load}
          onRegistered={(m) => (m.mandateType === "E" ? shareMandate(m) : setOpen("forms"))}
        />
      )}
      {open === "order" && (
        <NseOrderDialog
          investorId={investorId}
          startKind={startKind}
          mandates={usable}
          holdings={data.holdings ?? []}
          physical={data.physical}
          onClose={() => setOpen(null)}
          onSaved={load}
          onNeedMandate={() => setOpen("mandate")}
          onPlaced={(placed) => {
            setOpen(null);
            setShow("open");
            if (!placed.length) return;
            // A purchase is not complete until NSE knows how it is paid; anything else needs the client's approval.
            if (placed[0].kind === "purchase") setPaying({ orders: placed, fresh: true });
            else {
              toast.success(`Placed on NSE, no. ${placed[0].exchangeRef}`);
              shareOrder(placed[0]);
            }
          }}
        />
      )}
      {paying && (
        <PayDialog
          investorId={investorId}
          orders={paying.orders}
          others={unpaid.filter((o) => !paying.orders.some((p) => p.id === o.id))}
          mandates={approved}
          justPlaced={paying.fresh}
          onClose={() => setPaying(null)}
          onSaved={load}
          onLink={shareOrder}
        />
      )}
      {sipChange && <SipChangeDialog order={sipChange.order} mode={sipChange.mode} onClose={() => setSipChange(null)} onSaved={load} />}
      {sharing && <ShareDialog target={sharing} onClose={() => setSharing(null)} onDone={load} />}
    </section>
  );
}
