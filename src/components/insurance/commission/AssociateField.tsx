"use client";

/** "Associate / agency" on the policy form: who the policy came through, offered from the names already used. */
import { useEffect, useId, useState } from "react";
import { API, send } from "./api";

export function AssociateField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const id = useId();
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    send<{ associates: string[] }>(`${API}/options`, "GET").then((j) => { if (live) setNames(j.associates); }).catch(() => { /* only a typing aid */ });
    return () => { live = false; };
  }, []);
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium">Associate / agency (paid a payout)</label>
      <input id={id} className="input-base" list={`${id}-names`} maxLength={160} value={value} onChange={(e) => onChange(e.target.value)} />
      <datalist id={`${id}-names`}>{names.map((n) => <option key={n} value={n} />)}</datalist>
    </div>
  );
}
