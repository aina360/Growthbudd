"use client";

import { useEffect, useState } from "react";

/** The firm's Platform list, fetched once a Financial row can use it. */
export function usePlatforms(on: boolean): string[] {
  const [list, setList] = useState<string[]>([]);
  useEffect(() => {
    if (!on) return;
    let gone = false;
    fetch("/api/tasks/platforms")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { platforms?: string[] } | null) => !gone && setList(j?.platforms ?? []))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [on]);
  return list;
}
