"use client";

/** Whose policy it is: a list for someone who sees every policy, plain text for the rest. */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { messageOf, send } from "../commission/api";

export type Owner = { id: string; name: string };
const API = "/api/insurance/owner";

/** The people who can own a policy; empty while loading, and for someone who may not choose. */
export function usePolicyOwners(on: boolean): Owner[] {
  const [owners, setOwners] = useState<Owner[]>([]);
  useEffect(() => {
    if (!on) return;
    let live = true;
    send<{ owners: Owner[] }>(API, "GET").then((j) => { if (live) setOwners(j.owners); }).catch(() => { /* the owner stays as it is */ });
    return () => { live = false; };
  }, [on]);
  return owners;
}

export const changeOwners = (ids: string[], ownerId: string) => send<{ moved: number }>(API, "POST", { ids, ownerId });

export function OwnerSelect({ policyId, owner, owners }: { policyId: string; owner: Owner | null; owners: Owner[] }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const known = owners.some((o) => o.id === owner?.id);
  const change = async (id: string) => {
    if (!id || id === owner?.id) return;
    setBusy(true);
    try {
      await changeOwners([policyId], id);
      toast.success("Owner changed.");
      router.refresh();
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Select
      ariaLabel="Owner" value={owner?.id ?? ""} onChange={change} disabled={busy}
      options={[...(known ? [] : [{ value: owner?.id ?? "", label: owner?.name ?? "Not set" }]), ...owners.map((o) => ({ value: o.id, label: o.name }))]}
    />
  );
}
