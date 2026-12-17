"use client";

/**
 * "Pick from Agency Master" on the policy form's Agency & sourcing section:
 * choosing an agency fills the four fields below it, which stay editable.
 * Draws nothing when the master is empty or cannot be read.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { Select } from "@/components/ui/Select";
import type { Segment } from "@/lib/insurance/segment";

type Agency = {
  id: string;
  agencyCode: string | null;
  agencyName: string;
  insurer: string | null;
  segment: string | null;
  contactNo: string | null;
  email: string | null;
};

export type PickedAgency = { agencyCode: string; agencyName: string; agencyContact: string; agencyEmail: string };

export function AgencyPicker({ side, code, name, onPick }: {
  /** The policy's side: agencies of the other side are not offered. */
  side: Segment;
  code: string;
  name: string;
  onPick: (a: PickedAgency) => void;
}) {
  const [agencies, setAgencies] = useState<Agency[]>([]);

  useEffect(() => {
    let live = true;
    fetch("/api/agencies")
      .then((r) => (r.ok ? r.json() : { agencies: [] }))
      .then((j) => { if (live) setAgencies(Array.isArray(j.agencies) ? j.agencies : []); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const offered = agencies.filter((a) => !a.segment || a.segment === "both" || a.segment === side);
  if (!offered.length) return null;
  const chosen = offered.find((a) => (a.agencyCode ?? "") === code && a.agencyName === name);

  return (
    <div className="mb-3">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-xs font-medium">Pick from Agency Master</span>
        <Link href="/dashboard/agencies" target="_blank" className="text-xs text-muted-foreground hover:underline">Manage agencies</Link>
      </div>
      <Select
        ariaLabel="Pick from Agency Master"
        searchable
        searchPlaceholder="Search agency, code or company…"
        placeholder="Choose an agency to fill the fields below"
        value={chosen?.id ?? ""}
        onChange={(id) => {
          const a = offered.find((x) => x.id === id);
          if (a) onPick({ agencyCode: a.agencyCode ?? "", agencyName: a.agencyName, agencyContact: a.contactNo ?? "", agencyEmail: a.email ?? "" });
        }}
        options={offered.map((a) => ({ value: a.id, label: [a.agencyName, a.agencyCode, a.insurer].filter(Boolean).join(" · ") }))}
      />
    </div>
  );
}
