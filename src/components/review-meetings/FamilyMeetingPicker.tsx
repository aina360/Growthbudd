"use client";

/**
 * "Who is the meeting with?" → Family (firm switch meetingWithFamily): search a
 * family, then say which member attended. Both come from
 * GET /api/families/lookup, which only returns clients the viewer may open.
 */

import { useEffect, useRef, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import { SelectField } from "@/components/ui/SelectField";
import type { FamilyLite } from "@/lib/families/lookup";
import { familyMemberLabel } from "@/lib/review-meetings/family-label";

/** One family with every member the viewer may open; null while loading or unknown. */
export function useFamily(familyId: string): { family: FamilyLite | null; loading: boolean } {
  const [family, setFamily] = useState<FamilyLite | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!familyId) { setFamily(null); return; }
    const ctl = new AbortController();
    setLoading(true);
    fetch(`/api/families/lookup?familyId=${encodeURIComponent(familyId)}`, { cache: "no-store", signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : { family: null }))
      .then((j) => setFamily(j.family ?? null))
      .catch(() => { if (!ctl.signal.aborted) setFamily(null); })
      .finally(() => { if (!ctl.signal.aborted) setLoading(false); });
    return () => ctl.abort();
  }, [familyId]);
  return { family: family?.id === familyId ? family : null, loading };
}

export function FamilyMeetingPicker({
  familyId,
  memberId,
  onChange,
  locked,
}: {
  familyId: string;
  memberId: string;
  onChange: (v: { familyId: string; memberId: string }) => void;
  /** Opened from a family page: the family is fixed. */
  locked?: boolean;
}) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<FamilyLite[]>([]);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const { family, loading } = useFamily(familyId);

  useEffect(() => {
    if (familyId || q.trim().length < 2) { setFound([]); return; }
    const my = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await fetch(`/api/families/lookup?q=${encodeURIComponent(q.trim())}`, { cache: "no-store" });
        const j = r.ok ? await r.json() : { families: [] };
        if (my === seq.current) setFound(j.families ?? []);
      } catch { if (my === seq.current) setFound([]); } finally { if (my === seq.current) setBusy(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [q, familyId]);

  return (
    <div className="space-y-3">
      <div>
        <div className="text-xs font-semibold text-foreground/80 mb-1.5">Family</div>
        {familyId ? (
          <div className="input-base flex items-center justify-between gap-2">
            <span className={family ? "truncate" : "truncate text-muted-foreground"}>
              {family ? family.name : loading ? "Loading…" : "Family not found"}
              {family?.code && <span className="text-muted-foreground text-xs"> · {family.code}</span>}
            </span>
            {!locked && (
              <button type="button" onClick={() => onChange({ familyId: "", memberId: "" })} title="Choose another family" aria-label="Choose another family" className="btn-icon shrink-0">
                <X className="size-3.5" />
              </button>
            )}
          </div>
        ) : (
          <div className="relative">
            <Search className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search a family by name, code, head or any member…"
              aria-label="Search families"
              className="input-base w-full !pl-9 !pr-9"
            />
            {busy && <Loader2 className="size-4 animate-spin absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />}
            {found.length > 0 && (
              <ul className="absolute left-0 right-0 top-full z-30 mt-1 card-elevated bg-card max-h-72 overflow-y-auto scrollbar-thin py-1">
                {found.map((f) => (
                  <li key={f.id}>
                    <button type="button" onClick={() => { setQ(""); setFound([]); onChange({ familyId: f.id, memberId: "" }); }} className="w-full text-left px-3 py-2 hover:bg-secondary">
                      <div className="font-semibold text-sm">{f.name}{f.code ? <span className="text-muted-foreground font-normal"> · {f.code}</span> : null}</div>
                      <div className="text-2xs text-muted-foreground truncate">{f.members.map((m) => m.name).join(", ")}</div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {!familyId && q.trim().length >= 2 && !busy && found.length === 0 && (
          <p className="text-2xs text-muted-foreground mt-1">No family matches “{q.trim()}”.</p>
        )}
      </div>
      {familyId && (
        <label className="block">
          <div className="text-xs font-semibold text-foreground/80 mb-1.5">Client name who attended the meeting</div>
          <SelectField
            value={memberId}
            onChange={(e) => onChange({ familyId, memberId: e.target.value })}
            options={(family?.members ?? []).map((m) => ({ value: m.id, label: familyMemberLabel(m) }))}
            placeholder="Select a family member"
            className="w-full"
          />
        </label>
      )}
    </div>
  );
}
