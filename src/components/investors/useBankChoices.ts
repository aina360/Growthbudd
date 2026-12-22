"use client";

import { useEffect, useRef, useState } from "react";

/** Each client's banks (lib/investors/bank-choice), fetched once, when first needed. */
export function useBankChoices(investorIds: string[]): Record<string, string[]> {
  const [byId, setById] = useState<Record<string, string[]>>({});
  const asked = useRef(new Set<string>());
  const wanted = [...new Set(investorIds.filter(Boolean))].join(",");
  useEffect(() => {
    for (const id of wanted.split(",")) {
      if (!id || asked.current.has(id)) continue;
      asked.current.add(id);
      fetch(`/api/investors/${id}/bank-accounts`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { banks?: string[] } | null) => setById((m) => ({ ...m, [id]: j?.banks ?? [] })))
        .catch(() => asked.current.delete(id));
    }
  }, [wanted]);
  return byId;
}
