"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ArrowRightLeft, FileText, Home, LifeBuoy, PieChart, Target, User, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { CLIENT_NAV_ITEMS } from "./nav-items";

const ICONS: Record<string, LucideIcon> = {
  "/client": Home, "/client/investments": PieChart, "/client/goals": Target, "/client/orders": ArrowRightLeft,
  "/client/reports": FileText, "/client/requests": LifeBuoy, "/client/profile": User,
};

/** The tab bar has a sixth of a phone's width per item. */
const SHORT: Record<string, string> = { "/client/investments": "Portfolio" };

const isActive = (path: string, href: string) => (href === "/client" ? path === "/client" : path.startsWith(href));

/** `hide`: items this client does not get (Orders, when the firm takes no orders and they have none). */
export function ClientNavLinks({ hide = [] }: { hide?: string[] }) {
  const path = usePathname();
  return (
    <nav className="hidden md:flex gap-1 overflow-x-auto -mx-1 px-1" aria-label="Client">
      {CLIENT_NAV_ITEMS.filter((n) => !hide.includes(n.href)).map((n) => {
        const active = isActive(path, n.href);
        return (
          <Link
            key={n.href} href={n.href} aria-current={active ? "page" : undefined}
            className={cn("whitespace-nowrap rounded-md px-3 py-1.5 text-sm", active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary")}
          >
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Phones: the same items as a tab bar at the bottom, one thumb away. */
export function ClientBottomNav({ hide = [] }: { hide?: string[] }) {
  const path = usePathname();
  const items = CLIENT_NAV_ITEMS.filter((n) => !hide.includes(n.href));
  return (
    <nav className="md:hidden fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 backdrop-blur" aria-label="Client">
      <div className="grid" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((n) => {
          const active = isActive(path, n.href);
          const Icon = ICONS[n.href] ?? Home;
          return (
            <Link
              key={n.href} href={n.href} aria-current={active ? "page" : undefined}
              className={cn("flex flex-col items-center gap-0.5 py-2 text-2xs", active ? "text-primary font-medium" : "text-muted-foreground")}
            >
              <Icon className="size-5" aria-hidden />
              <span className="truncate max-w-full px-0.5">{SHORT[n.href] ?? n.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

export function MemberSwitcher({ members, viewingId }: { members: Array<{ id: string; name: string }>; viewingId: string }) {
  const [busy, setBusy] = useState(false);
  if (members.length < 2) return null;
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground hidden sm:inline">Viewing</span>
      <select
        className="input-base h-8 py-0 text-sm" value={viewingId} disabled={busy}
        onChange={async (e) => {
          setBusy(true);
          await fetch("/api/client/view", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ investorId: e.target.value }) });
          window.location.reload();
        }}
      >
        {members.map((m, i) => <option key={m.id} value={m.id}>{i === 0 ? `${m.name} (you)` : m.name}</option>)}
      </select>
    </label>
  );
}

export function LogoutButton() {
  return (
    <button
      type="button" className="shrink-0 whitespace-nowrap text-sm text-muted-foreground hover:text-foreground"
      onClick={async () => { await fetch("/api/client/auth/logout", { method: "POST" }); window.location.href = "/client/login"; }}
    >
      Sign out
    </button>
  );
}

/** A family member's name that opens their own Home. */
export function OpenMember({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button" className={cn("text-left", className)} disabled={busy}
      onClick={async () => {
        setBusy(true);
        const res = await fetch("/api/client/view", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ investorId: id }) }).catch(() => null);
        if (res?.ok) window.location.href = "/client"; else setBusy(false);
      }}
    >
      {children}
    </button>
  );
}
