"use client";

/** What the policy form asks the server for a firm with "insurancePolicyCare". */
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDate } from "@/lib/format";
import { messageOf, send } from "../commission/api";

type Renewable = { id: string; policyType: string; planName: string; insurer: string; policyNumber: string | null; endsOn: string | null };

/** The client's policies this one can renew, as choices; never itself. */
export function useRenewable(investorId: string | null, self?: string | null): Array<{ id: string; label: string }> {
  const [list, setList] = useState<Array<{ id: string; label: string }>>([]);
  useEffect(() => {
    setList([]);
    if (!investorId) return;
    let live = true;
    send<{ policies: Renewable[] }>(`/api/insurance/renewable?investorId=${investorId}`, "GET")
      .then((j) => {
        if (live) setList(j.policies.filter((p) => p.id !== self).map((p) => ({ id: p.id, label: [p.policyNumber || p.planName, p.insurer, p.endsOn ? `ends ${formatDate(p.endsOn)}` : null].filter(Boolean).join(" · ") })));
      })
      .catch(() => { /* the server still finds the renewed policy on its own */ });
    return () => { live = false; };
  }, [investorId, self]);
  return list;
}

/** The document the form was filled from, kept as the policy copy once the policy is saved; `name` while there is one. */
export function usePolicyCopy(on: boolean) {
  const file = useRef<File | null>(null);
  const [name, setName] = useState<string | null>(null);
  const keep = useCallback((f: File | null) => { file.current = on ? f : null; setName(file.current?.name ?? null); }, [on]);
  /** Null when there is nothing to add or it was added; else why it was not. */
  const attach = useCallback(async (policyId: string): Promise<string | null> => {
    if (!file.current) return null;
    try {
      const body = new FormData();
      body.set("file", file.current);
      body.set("kind", "policy");
      await send(`/api/insurance/${policyId}/files`, "POST", body);
      keep(null);
      return null;
    } catch (e) {
      return messageOf(e);
    }
  }, [keep]);
  return { name, keep, attach };
}
