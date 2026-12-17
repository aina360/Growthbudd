"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { CLIENT_NAV_ITEMS } from "./nav-items";

export function ClientNavLinks({ hide = [] }: { hide?: string[] }) {
  const path = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto -mx-1 px-1" aria-label="Client">
      {CLIENT_NAV_ITEMS.filter((n) => !hide.includes(n.href)).map((n) => {
        const active = n.href === "/client" ? path === "/client" : path.startsWith(n.href);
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
      type="button" className="text-sm text-muted-foreground hover:text-foreground"
      onClick={async () => { await fetch("/api/client/auth/logout", { method: "POST" }); window.location.href = "/client/login"; }}
    >
      Sign out
    </button>
  );
}
