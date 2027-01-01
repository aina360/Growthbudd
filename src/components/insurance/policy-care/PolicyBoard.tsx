"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useConfirm } from "@/components/ui/ConfirmProvider";
import { useToast } from "@/components/ui/Toast";
import { formatDate, formatMoney } from "@/lib/format";
import { messageOf, send } from "../commission/api";

export type BoardCard = { id: string; status: string; client: string | null; product: string; insurer: string; number: string | null; premium: number | null; due: string | null; owner: string | null };
export type BoardColumn = { status: string; label: string; count: number };

/** A claim sets these itself, on the claim's own page. */
const BY_CLAIM = ["claim_filed", "claim_settled"];
/** Moving a policy here ends it, so it is asked first. */
const ENDS = ["cancelled", "surrendered", "lapsed"];

/** The policies one filter leaves, a column for each status. Drag a card to change the policy's status. */
export function PolicyBoard({ columns, cards, canMove }: { columns: BoardColumn[]; cards: BoardCard[]; canMove: boolean }) {
  const router = useRouter(), toast = useToast(), confirm = useConfirm();
  const [rows, setRows] = useState(cards);
  const [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null);
  useEffect(() => setRows(cards), [cards]);
  const label = (s: string) => columns.find((c) => c.status === s)?.label ?? s;

  const move = async (id: string, to: string) => {
    const card = rows.find((r) => r.id === id);
    if (!card || card.status === to || busy) return;
    if (ENDS.includes(to) && !(await confirm({ title: `Mark this policy ${label(to).toLowerCase()}?`, message: [card.client, card.number].filter(Boolean).join(" · "), confirmLabel: "Mark", tone: "danger" }))) return;
    const place = (status: string) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, status } : r)));
    place(to);
    setBusy(id);
    try {
      await send(`/api/insurance/${id}`, "PATCH", { status: to });
      toast.success(`Moved to ${label(to)}.`);
      router.refresh();
    } catch (e) {
      place(card.status);
      toast.error(messageOf(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex gap-3 overflow-x-auto pb-3">
      {columns.map((c) => {
        const list = rows.filter((r) => r.status === c.status), drop = canMove && !BY_CLAIM.includes(c.status);
        // The count is the whole list's; a card just dragged moves it before the page does.
        const count = c.count + list.length - cards.filter((r) => r.status === c.status).length;
        return (
          <section
            key={c.status} aria-label={c.label}
            onDragOver={(e) => { if (drop) { e.preventDefault(); setOver(c.status); } }}
            onDragLeave={() => setOver((s) => (s === c.status ? null : s))}
            onDrop={(e) => { e.preventDefault(); setOver(null); if (drop && drag) void move(drag, c.status); setDrag(null); }}
            className={`w-72 shrink-0 rounded-xl bg-secondary/40 p-2 ${over === c.status ? "ring-2 ring-primary/40" : ""}`}
          >
            <div className="flex items-center justify-between px-1.5 py-1.5">
              <h3 className="text-xs font-semibold">{c.label}</h3>
              <span className="chip bg-card text-2xs text-muted-foreground tabular-nums">{count.toLocaleString("en-IN")}</span>
            </div>
            <div className="max-h-[36rem] min-h-16 space-y-2 overflow-y-auto">
              {list.map((r) => (
                <Link
                  key={r.id} href={`/dashboard/insurance/${r.id}`} draggable={canMove && !BY_CLAIM.includes(r.status)} onDragStart={() => setDrag(r.id)} onDragEnd={() => setDrag(null)}
                  className={`block rounded-lg border bg-card p-2.5 text-xs hover:border-primary/50 ${busy === r.id ? "opacity-60" : ""}`}
                >
                  <span className="block truncate text-sm font-medium">{r.client ?? "No client"}</span>
                  <span className="block truncate text-muted-foreground">{[r.product, r.insurer].filter(Boolean).join(" · ")}</span>
                  {r.number && <span className="block truncate text-muted-foreground">{r.number}</span>}
                  <span className="mt-1.5 flex items-center justify-between gap-2">
                    <span className="font-medium tabular-nums">{r.premium == null ? "" : formatMoney(r.premium, { scale: "full" })}</span>
                    {r.due && <span className="text-muted-foreground">Due {formatDate(r.due)}</span>}
                  </span>
                  {r.owner && <span className="mt-1 block truncate text-muted-foreground">{r.owner}</span>}
                </Link>
              ))}
              {count > list.length && <p className="px-1.5 py-1 text-2xs text-muted-foreground">Latest {list.length} of {count.toLocaleString("en-IN")}</p>}
            </div>
          </section>
        );
      })}
    </div>
  );
}
