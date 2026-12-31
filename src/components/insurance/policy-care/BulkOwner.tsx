"use client";

/** Tick policies in the list and give them all one owner, or delete them. Wraps the server-rendered table; the ticks are its cells. */
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { plural } from "@/lib/plural";
import { messageOf } from "../commission/api";
import { DeletePolicies } from "./DeletePolicies";
import { changeOwners, type Owner } from "./OwnerSelect";

type Picked = { chosen: Set<string>; toggle: (id: string) => void; all: boolean; toggleAll: () => void };
const Ctx = createContext<Picked | null>(null);

export function PolicySelection({ ids, owners, children }: { ids: string[]; owners: Owner[]; children: ReactNode }) {
  const router = useRouter();
  const toast = useToast();
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [ownerId, setOwnerId] = useState("");
  const [busy, setBusy] = useState(false);
  // Only rows on screen count: a tick does not follow onto another page or filter.
  const chosen = useMemo(() => new Set(ids.filter((id) => ticked.has(id))), [ids, ticked]);
  const all = ids.length > 0 && chosen.size === ids.length;
  const value: Picked = {
    chosen, all, toggleAll: () => setTicked(all ? new Set() : new Set(ids)),
    toggle: (id) => setTicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; }),
  };

  const save = async () => {
    setBusy(true);
    try {
      const { moved } = await changeOwners([...chosen], ownerId);
      toast.success(moved ? `Owner changed on ${moved} ${plural("policy", moved)}.` : "They already have this owner.");
      setTicked(new Set());
      setOwnerId("");
      router.refresh();
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Ctx.Provider value={value}>
      {chosen.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b bg-secondary/40 px-4 py-2 text-sm">
          <span className="font-semibold">{chosen.size} selected</span>
          <Select ariaLabel="New owner" className="w-48" value={ownerId} onChange={setOwnerId} options={[{ value: "", label: "Choose owner…" }, ...owners.map((o) => ({ value: o.id, label: o.name }))]} />
          <Button size="sm" variant="primary" disabled={!ownerId} loading={busy} onClick={save}>Change owner</Button>
          <DeletePolicies ids={[...chosen]} onDone={() => setTicked(new Set())} />
          <Button size="sm" variant="ghost" onClick={() => setTicked(new Set())}>Clear</Button>
        </div>
      )}
      {children}
    </Ctx.Provider>
  );
}

export function TickAll() {
  const c = useContext(Ctx);
  return c && <input type="checkbox" aria-label="Select every policy on this page" checked={c.all} onChange={c.toggleAll} />;
}
export function Tick({ id, name }: { id: string; name: string }) {
  const c = useContext(Ctx);
  return c && <input type="checkbox" aria-label={`Select ${name}`} checked={c.chosen.has(id)} onChange={() => c.toggle(id)} />;
}
