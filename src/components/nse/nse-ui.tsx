"use client";

/**
 * Shared pieces of the NSE screens (the client page's section and the NSE
 * Orders page), so an order looks and behaves the same in both:
 *   KindIcon       one icon and hue per kind of order; SchemeName the fund's name
 *   JourneyBar     the steps an order goes through, done / now / to do
 *   ActionMenu     "⋯" with labelled actions — never a row of bare icons
 *   ShareDialog    the client's NSE link: copy, email, WhatsApp, or NSE resends
 *   useOrderActions  the calls behind them
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Check, Copy, HandCoins, Landmark, Mail, MessageCircle, Minus, MoreHorizontal, Repeat, Send, Shuffle, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { MENU_ITEM, MENU_ITEM_DANGER } from "@/components/ui/menu-item-class";
import type { Journey } from "@/lib/nse/journey";
import { splitScheme } from "@/lib/nse/scheme-name";

export const KIND_LABEL: Record<string, string> = { purchase: "Buy", redemption: "Redeem", xsip: "SIP", switch: "Switch", stp: "STP", swp: "SWP" };
export const isPlan = (k: string) => k === "xsip" || k === "stp" || k === "swp";

/** An order's money, to the rupee: "₹1.50 L" is no way to check what is being sent to NSE. */
export const rupees = (v: number | string | null | undefined) => (v == null || v === "" ? "—" : `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);

/** For a dialog's onOpenAutoFocus: start on the option that is chosen. A focus ring on the first one reads as a second choice. */
export function focusChosen(e: Event) {
  const chosen = (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(".nse-quick [aria-pressed=true], .nse-choice input:checked");
  if (!chosen) return;
  e.preventDefault();
  chosen.focus();
}

const short = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
/** 250000 → "2.5 lakh": one zero too many is hard to see in digits. */
export function inWords(v: number | string): string {
  const n = Number(v);
  if (!(n >= 1000)) return "";
  return n >= 1e7 ? `${short(n / 1e7)} crore` : n >= 1e5 ? `${short(n / 1e5)} lakh` : `${short(n / 1000)} thousand`;
}

/** A rupee amount: ₹ in front, the size of it in words behind, and one-tap amounts below. */
export function MoneyInput({ id, describedBy, value, onChange, presets = [] }: { id: string; describedBy?: string; value: string; onChange: (v: string) => void; presets?: Array<{ label: string; value: number }> }) {
  return (
    <div className="space-y-2">
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden>
          ₹
        </span>
        <input id={id} aria-describedby={describedBy} inputMode="decimal" autoComplete="off" className="input-base w-full pl-7 pr-28 font-medium tabular-nums" value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))} />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{inWords(value)}</span>
      </div>
      {presets.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {presets.map((p) => (
            <button
              key={p.label}
              type="button"
              aria-pressed={Number(value) === p.value}
              onClick={() => onChange(String(p.value))}
              className={`h-7 rounded-full border px-2.5 text-xs tabular-nums transition-colors ${Number(value) === p.value ? "border-primary bg-accent font-medium text-accent-foreground" : "hover:bg-secondary"}`}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
export const amounts = (list: number[], min = 0) => list.filter((n) => n >= min).map((n) => ({ label: rupees(n), value: n }));

export async function post(url: string, body: unknown) {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    return { ok: res.ok, j };
  } catch {
    return { ok: false, j: { error: "No connection. Check the status before trying again." } as Record<string, any> };
  }
}

export function todayIso() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Copy, and say so honestly: a browser can refuse the clipboard. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Each kind of order keeps one icon and one hue on every NSE screen. */
const KIND_LOOK: Record<string, [LucideIcon, string]> = {
  purchase: [ArrowDownToLine, "--metric-emerald"],
  xsip: [Repeat, "--metric-indigo"],
  redemption: [ArrowUpFromLine, "--metric-amber"],
  switch: [ArrowLeftRight, "--metric-violet"],
  stp: [Shuffle, "--metric-cyan"],
  swp: [HandCoins, "--metric-rose"],
  mandate: [Landmark, "--metric-indigo"],
};
export function KindIcon({ kind }: { kind: string }) {
  const [Icon, hue] = KIND_LOOK[kind] ?? KIND_LOOK.purchase;
  return (
    <span className="nse-icon" style={{ ["--c" as string]: `hsl(var(${hue}))` }} aria-hidden>
      <Icon className="size-4" />
    </span>
  );
}

/** "HDFC Flexi Cap Fund - Regular Plan - Growth" → the fund, and the plan in a quieter voice. */
export function SchemeName({ name }: { name: string }) {
  const [fund, plan] = splitScheme(name);
  return (
    <>
      {fund}
      {plan && <span className="font-normal text-muted-foreground"> {plan}</span>}
    </>
  );
}

const SAID: Record<Journey["steps"][number]["state"], string> = { done: "done", now: "in progress", todo: "to do", failed: "failed", skipped: "not needed" };

/** The order's steps as joined dots; where there is no room for the words, the current step is named below. */
export function JourneyBar({ steps }: { steps: Journey["steps"] }) {
  const i = Math.max(0, steps.findIndex((s) => s.state === "now" || s.state === "failed"));
  const here = steps[i];
  return (
    <div>
      <ol className="nse-steps" aria-label="Where this order stands">
        {steps.map((s) => (
          <li key={s.key} className="nse-step" data-state={s.state} title={[s.label, s.note].filter(Boolean).join(" · ")}>
            <span className="nse-dot" aria-hidden>
              {s.state === "done" ? <Check className="size-3" /> : s.state === "failed" ? <X className="size-3" /> : s.state === "skipped" ? <Minus className="size-3" /> : null}
            </span>
            <span className="nse-step-label">
              {s.label}
              <span className="sr-only"> ({SAID[s.state]})</span>
            </span>
          </li>
        ))}
      </ol>
      {here && (
        <div className={`nse-step-now ${here.state === "failed" ? "text-destructive" : ""}`} aria-hidden>
          {here.label}{" "}
          <span className="font-normal text-muted-foreground">
            {i + 1} of {steps.length}
          </span>
        </div>
      )}
    </div>
  );
}

export type MenuAction = { label: string; icon?: ReactNode; onClick: () => void; danger?: boolean };

/** A "⋯" (or a labelled button) with labelled actions. On <body>, so a table never clips it. */
export function ActionMenu({ items, label, text }: { items: MenuAction[]; label: string; text?: string }) {
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const open = pos !== null;

  useEffect(() => {
    if (!open) return;
    const close = () => setPos(null);
    const onDown = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
        trigger.current?.focus();
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const rows = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
      const at = rows.indexOf(document.activeElement as HTMLButtonElement);
      rows[(at + (e.key === "ArrowDown" ? 1 : rows.length - 1) + (at < 0 && e.key === "ArrowUp" ? 1 : 0)) % rows.length]?.focus();
    };
    menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!items.length) return null;
  function toggle() {
    if (open) return setPos(null);
    const r = trigger.current!.getBoundingClientRect();
    const height = items.length * 38 + 16;
    const right = Math.max(8, window.innerWidth - r.right);
    setPos(r.bottom + 4 + height > window.innerHeight && r.top > height ? { right, bottom: window.innerHeight - r.top + 4 } : { right, top: r.bottom + 4 });
  }
  return (
    <>
      {text ? (
        <Button ref={trigger} size="sm" variant="ghost" onClick={toggle} aria-haspopup="menu" aria-expanded={open} icon={<MoreHorizontal className="size-4" aria-hidden />}>
          {text}
        </Button>
      ) : (
        <button ref={trigger} type="button" className="btn-icon" onClick={toggle} aria-label={label} aria-haspopup="menu" aria-expanded={open}>
          <MoreHorizontal className="size-4" aria-hidden />
        </button>
      )}
      {open &&
        createPortal(
          <div ref={menu} role="menu" aria-label={label} style={pos!} className="fixed z-50 w-60 rounded-lg border bg-popover p-1.5 shadow-lg">
            {items.map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                className={it.danger ? MENU_ITEM_DANGER : MENU_ITEM}
                onClick={() => {
                  setPos(null);
                  it.onClick();
                }}
              >
                {it.icon}
                {it.label}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  );
}

export type ShareTarget = { url: string; what: string; client?: string | null };

/** Get NSE's link for the client and hand it over: copy, email, WhatsApp, or let NSE resend it. */
export function ShareDialog({ target, onClose, onDone }: { target: ShareTarget; onClose: () => void; onDone: () => Promise<void> | void }) {
  const toast = useToast();
  const [links, setLinks] = useState<Array<{ holder: string; link: string }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    void (async () => {
      const { ok, j } = await post(target.url, { action: "link" });
      if (gone) return;
      if (!ok || !j.link) {
        setError(j.error ?? "NSE has no link for this.");
        return setLinks([]);
      }
      const others = (j.others ?? []) as Array<{ holder: string; link: string }>;
      setLinks([{ holder: others.length ? "First holder" : "The client", link: j.link as string }, ...others]);
    })();
    return () => {
      gone = true;
    };
  }, [target.url]);

  async function send(channel: "email" | "whatsapp") {
    setBusy(channel);
    const { ok, j } = await post(target.url, { action: "send", channel });
    if (ok && j.sent) {
      toast.success(j.message);
      await onDone();
      return onClose();
    }
    setBusy(null);
    if (!ok) return toast.error(j.error ?? "Could not send");
    if (channel === "whatsapp" && j.waMeUrl) {
      toast.info("Opening WhatsApp so you can send it yourself.");
      window.open(j.waMeUrl, "_blank", "noopener");
      return;
    }
    toast.error(j.message ?? "Could not send");
  }
  async function resend() {
    setBusy("nse");
    const { ok, j } = await post(target.url, { action: "resend" });
    setBusy(null);
    if (!ok) return toast.error(j.error ?? "NSE did not resend it");
    toast.success("NSE has sent it to the client again.");
    await onDone();
  }

  const ready = !!links?.length;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send the client NSE&apos;s link</DialogTitle>
        </DialogHeader>
        <p className="mt-1 text-sm text-muted-foreground">{target.what}</p>
        <div className="mt-4 space-y-3 text-sm">
          {links === null && <div className="h-10 animate-pulse rounded-md bg-secondary/60" aria-label="Getting the link from NSE" />}
          {error && <p className="rounded-md bg-warning/5 px-3 py-2" role="alert">{error}</p>}
          {links?.map((l) => (
            <div key={l.holder} className="flex items-center gap-2 rounded-md bg-secondary/70 py-1 pl-3 pr-1">
              <div className="min-w-0 flex-1">
                {links.length > 1 && <div className="text-xs text-muted-foreground">{l.holder}</div>}
                <div className="truncate font-mono text-xs">{l.link}</div>
              </div>
              <Button
                size="sm"
                icon={<Copy className="size-4" aria-hidden />}
                onClick={async () => ((await copyText(l.link)) ? toast.success("Link copied") : toast.error("Could not copy. Select the link and copy it."))}
              >
                Copy
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={!ready} loading={busy === "whatsapp"} icon={<MessageCircle className="size-4" aria-hidden />} onClick={() => send("whatsapp")}>
              WhatsApp
            </Button>
            <Button disabled={!ready} loading={busy === "email"} icon={<Mail className="size-4" aria-hidden />} onClick={() => send("email")}>
              Email
            </Button>
            <Button variant="ghost" loading={busy === "nse"} icon={<Send className="size-4" aria-hidden />} onClick={resend}>
              Ask NSE to resend
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type ActionOrder = { id: string; kind: string; schemeName: string | null; exchangeRef: string | null };

/** The calls behind an order's actions, with their messages. */
export function useOrderActions(reload: () => Promise<void> | void) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function run(id: string, body: Record<string, unknown>, done: string) {
    setBusy(id);
    const { ok, j } = await post(`/api/nse/orders/${id}`, body);
    if (!ok) {
      setBusy(null);
      toast.error(j.error ?? "NSE did not answer");
      return false;
    }
    toast.success(done);
    await reload();
    setBusy(null);
    return true;
  }
  return {
    busy,
    checkPayment: (o: ActionOrder) => run(o.id, { action: "check_payment" }, "Payment checked with NSE"),
    cancel: async (o: ActionOrder) => {
      const yes = await confirmDialog({
        title: isPlan(o.kind) ? `Cancel this ${KIND_LABEL[o.kind]} on NSE?` : "Cancel this order on NSE?",
        message: `${o.schemeName ?? "This order"}, NSE no. ${o.exchangeRef}. This cannot be undone.${isPlan(o.kind) ? " An instalment due in the next two working days may still go through." : ""}`,
        confirmLabel: "Cancel on NSE",
        tone: "danger",
      });
      return yes ? run(o.id, { action: "cancel", reasonCode: o.kind === "xsip" ? "13" : undefined, reasonText: "Requested by the client" }, "Cancelled on NSE") : false;
    },
  };
}
