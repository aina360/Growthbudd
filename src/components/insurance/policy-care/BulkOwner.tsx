"use client";

/** Tick policies or claims in their list and give them all one owner, or delete them. Wraps the server-rendered table; the ticks are its cells. */
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useCanDelete } from "@/components/common/CanDelete";
import { useFirmFlag } from "@/components/common/FirmFlags";
import { Button } from "@/components/ui/Button";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { plural } from "@/lib/plural";
import { messageOf, send } from "../commission/api";
import { DeletePolicies } from "./DeletePolicies";
import { changeOwners, type Owner } from "./OwnerSelect";

type Picked = { chosen: Set<string>; toggle: (id: string) => void; all: boolean; toggleAll: () => void };
const Ctx = createContext<Picked | null>(null);

const CLAIMS = "/api/insurance-claims/bulk";
export const PolicySelection = (p: { ids: string[]; owners: Owner[]; children: ReactNode }) => <RowSelection noun="policy" {...p} />;
export const ClaimSelection = (p: { ids: string[]; owners: Owner[]; children: ReactNode }) => <RowSelection noun="claim" {...p} />;

function RowSelection({ noun, ids, owners, children }: { noun: "policy" | "claim"; ids: string[]; owners: Owner[]; children: ReactNode }) {
  const mayDelete = useCanDelete() && noun === "claim", bin = useFirmFlag("insuranceBin");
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

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    try {
      toast.success(await work());
      setTicked(new Set());
      setOwnerId("");
      router.refresh();
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () => run(async () => {
    const { moved } = noun === "claim" ? await send<{ moved: number }>(CLAIMS, "POST", { do: "owner", ids: [...chosen], ownerId }) : await changeOwners([...chosen], ownerId);
    return moved ? `Owner changed on ${moved} ${plural(noun, moved)}.` : "They already have this owner.";
  });
  const remove = async () => {
    const n = chosen.size;
    if (!(await confirmDialog({ title: `Delete ${n} ${plural(noun, n)}?`, message: bin ? `${n === 1 ? "It" : "They"} can be restored from Trash for 180 days.` : `${n === 1 ? "It" : "They"} and the files on ${n === 1 ? "it" : "them"} will be removed for good.`, confirmLabel: "Delete", tone: "danger" }))) return;
    await run(async () => {
      const { deleted } = await send<{ deleted: number }>(CLAIMS, "POST", { do: "delete", ids: [...chosen] });
      return `${deleted} ${plural(noun, deleted)} ${bin ? "moved to Trash" : "deleted"}.`;
    });
  };

  return (
    <Ctx.Provider value={value}>
      {chosen.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b bg-secondary/40 px-4 py-2 text-sm">
          <span className="font-semibold">{chosen.size} selected</span>
          {owners.length > 0 && <Select ariaLabel="New owner" className="w-48" value={ownerId} onChange={setOwnerId} options={[{ value: "", label: "Choose owner…" }, ...owners.map((o) => ({ value: o.id, label: o.name }))]} />}
          {owners.length > 0 && <Button size="sm" variant="primary" disabled={!ownerId} loading={busy} onClick={save}>Change owner</Button>}
          {mayDelete && <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={remove}>Delete</Button>}
          {noun === "policy" && <DeletePolicies ids={[...chosen]} onDone={() => setTicked(new Set())} />}
          <Button size="sm" variant="ghost" onClick={() => setTicked(new Set())}>Clear</Button>
        </div>
      )}
      {children}
    </Ctx.Provider>
  );
}

export function TickAll() {
  const c = useContext(Ctx);
  return c && <input type="checkbox" aria-label="Select everything on this page" checked={c.all} onChange={c.toggleAll} />;
}
export function Tick({ id, name }: { id: string; name: string }) {
  const c = useContext(Ctx);
  return c && <input type="checkbox" aria-label={`Select ${name}`} checked={c.chosen.has(id)} onChange={() => c.toggle(id)} />;
}
