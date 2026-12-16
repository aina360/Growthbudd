"use client";

/**
 * Who the proposal is for: an existing client, a family (optionally one
 * member of it), or a lead. Moved unchanged in behaviour from the old
 * one-page proposal form into the builder's first step.
 */

import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { InvestorLookup } from "@/components/common/InvestorLookup";
import { roleLabel } from "@/lib/families/roles";

export type Recipient = { type: "investor" | "lead" | "family"; id: string; name: string };
type Mode = Recipient["type"];
/** A row of GET /api/families — the database's own column names. */
type FamilyRow = { id: string; family_name: string | null; head_name: string | null };

const initials = (name: string) =>
  name
    .split(" ")
    .map((n) => n[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

export function RecipientPicker({
  value,
  onChange,
  familyMemberId,
  onFamilyMember,
  locked,
}: {
  value: Recipient | null;
  onChange: (r: Recipient | null) => void;
  familyMemberId: string | null;
  onFamilyMember: (id: string | null) => void;
  /** Editing an existing proposal: the recipient is fixed. */
  locked?: boolean;
}) {
  const [mode, setMode] = useState<Mode>(value?.type ?? "investor");
  const [leadQuery, setLeadQuery] = useState("");
  const [leadResults, setLeadResults] = useState<any[]>([]);
  /** Null while the first answer is on its way. */
  const [familyOptions, setFamilyOptions] = useState<FamilyRow[] | null>(null);
  const [familyQuery, setFamilyQuery] = useState("");
  const [familyError, setFamilyError] = useState(false);
  const [familyMembers, setFamilyMembers] = useState<any[]>([]);
  const [familyHeadId, setFamilyHeadId] = useState<string | null>(null);

  // Follow a recipient set from outside (a ?investorId= prefill, an edit load).
  useEffect(() => {
    if (value?.type) setMode(value.type);
  }, [value?.type]);

  useEffect(() => {
    if (mode !== "lead" || leadQuery.trim().length < 2) {
      setLeadResults([]);
      return;
    }
    const t = setTimeout(async () => {
      const r = await fetch(`/api/search?q=${encodeURIComponent(leadQuery)}&modules=leads&limit=20`);
      const j = await r.json().catch(() => ({}));
      setLeadResults(j.leads ?? []);
    }, 220);
    return () => clearTimeout(t);
  }, [leadQuery, mode]);

  // Search on the server: a firm has more families than one page of the list.
  useEffect(() => {
    if (mode !== "family") return;
    let dead = false;
    const q = familyQuery.trim();
    const t = setTimeout(
      () => {
        fetch(`/api/families?limit=30${q ? `&q=${encodeURIComponent(q)}` : ""}`)
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
          .then((j) => {
            if (dead) return;
            setFamilyOptions(j.families ?? []);
            setFamilyError(false);
          })
          .catch(() => {
            if (!dead) setFamilyError(true);
          });
      },
      q ? 220 : 0,
    );
    return () => {
      dead = true;
      clearTimeout(t);
    };
  }, [mode, familyQuery]);

  // A picked family loads its members for the optional "address to" choice.
  useEffect(() => {
    if (value?.type !== "family") {
      setFamilyMembers([]);
      return;
    }
    let dead = false;
    fetch(`/api/families/${value.id}/full`)
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((j) => {
        if (dead) return;
        setFamilyMembers(j.members ?? []);
        setFamilyHeadId(j.primary?.id ?? null);
      })
      .catch(() => {});
    return () => {
      dead = true;
    };
  }, [value?.type, value?.id]);

  const switchMode = (m: Mode) => {
    setMode(m);
    onChange(null);
    onFamilyMember(null);
  };

  if (locked && value) {
    return (
      <Picked
        name={value.name}
        sub={value.type === "lead" ? "Lead" : value.type === "family" ? "Family group" : "Client"}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {(
          [
            ["investor", "Existing client"],
            ["family", "Family / Family head"],
            ["lead", "Lead (prospect)"],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            onClick={() => switchMode(m)}
            aria-pressed={mode === m}
            className={`rounded-lg border p-3 text-sm font-medium transition ${
              mode === m ? "border-brand-cyan bg-brand-cyan-light/40 text-brand-cyan-deep" : "border-border hover:bg-secondary"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "investor" ? (
        <InvestorLookup
          value={value?.type === "investor" ? value.id : null}
          displayName={value?.type === "investor" ? value.name : null}
          onSelect={(id, name) => onChange({ type: "investor", id, name })}
          onClear={() => onChange(null)}
          placeholder="Search client by name, PAN, mobile, or email…"
        />
      ) : mode === "family" ? (
        value?.type === "family" ? (
          <div className="space-y-3">
            <Picked name={value.name} sub="Family group · contact resolves to the head" onClear={() => { onChange(null); onFamilyMember(null); }} />
            {familyMembers.length > 0 && (
              <div className="rounded-lg border border-border bg-secondary/30 p-3">
                <div className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground mb-2">
                  Address proposal to (optional)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  <MemberButton active={!familyMemberId} onClick={() => onFamilyMember(null)} title="Whole family" sub="Default · contact = head" />
                  {familyMembers.map((m: any) => (
                    <MemberButton
                      key={m.id}
                      active={familyMemberId === m.id}
                      onClick={() => onFamilyMember(m.id)}
                      title={m.name}
                      sub={`${m.familyRole ? roleLabel(m.familyRole) : "Member"}${m.id === familyHeadId ? " · Head" : ""}`}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div>
            <input
              value={familyQuery}
              onChange={(e) => setFamilyQuery(e.target.value)}
              placeholder="Search families by family name or head name…"
              className="input-base"
              aria-label="Search families"
            />
            {familyError ? (
              <p className="text-2xs text-destructive mt-1">Families could not be loaded.</p>
            ) : familyOptions === null ? (
              <p className="text-2xs text-muted-foreground mt-1">Loading families…</p>
            ) : (
              <ul className="mt-1 card-elevated max-h-72 overflow-y-auto scrollbar-thin">
                {familyOptions.map((f) => {
                  const display = f.family_name || (f.head_name ? `${f.head_name} Family` : "Family");
                  return (
                    <li key={f.id}>
                      <button
                        type="button"
                        onClick={() => onChange({ type: "family", id: f.id, name: display })}
                        className="w-full text-left px-3 py-2 hover:bg-brand-cyan-light/40 flex items-center gap-2"
                      >
                        <Avatar name={display} />
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-sm truncate">{display}</div>
                          <div className="text-2xs text-muted-foreground">Head · {f.head_name || "—"}</div>
                        </div>
                      </button>
                    </li>
                  );
                })}
                {familyOptions.length === 0 && (
                  <li className="px-3 py-3 text-xs text-muted-foreground text-center">
                    {familyQuery.trim() ? `No families match “${familyQuery}”.` : "No families yet."}
                  </li>
                )}
              </ul>
            )}
          </div>
        )
      ) : value?.type === "lead" ? (
        <Picked name={value.name} sub="Lead" onClear={() => onChange(null)} />
      ) : (
        <div className="relative">
          <input
            value={leadQuery}
            onChange={(e) => setLeadQuery(e.target.value)}
            placeholder="Search leads by name, phone, or email…"
            className="input-base"
            aria-label="Search leads"
          />
          {leadResults.length > 0 && (
            <div className="absolute left-0 right-0 mt-1 z-30 card-elevated max-h-60 overflow-y-auto scrollbar-thin">
              <ul className="py-1.5">
                {leadResults.map((l: any) => (
                  <li key={l.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onChange({ type: "lead", id: l.id, name: l.name });
                        setLeadQuery("");
                        setLeadResults([]);
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-brand-cyan-light/40"
                    >
                      <div className="font-semibold text-sm">{l.name}</div>
                      <div className="text-2xs text-muted-foreground">
                        {l.phone ?? "—"} · {l.stage} · {l.source}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Avatar({ name }: { name: string }) {
  return (
    <div className="size-7 rounded-full brand-gradient text-white grid place-items-center text-2xs font-bold flex-shrink-0 shadow-sm">
      {initials(name)}
    </div>
  );
}

function Picked({ name, sub, onClear }: { name: string; sub: string; onClear?: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 flex items-center gap-2 rounded-lg border border-brand-cyan/40 bg-brand-cyan-light/40 px-3 py-2 min-w-0">
        <Avatar name={name} />
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-sm truncate">{name}</div>
          <div className="text-2xs text-muted-foreground">{sub}</div>
        </div>
      </div>
      {onClear && (
        <button type="button" onClick={onClear} className="btn-icon" title="Change recipient" aria-label="Change recipient">
          <Trash2 className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function MemberButton({ active, onClick, title, sub }: { active: boolean; onClick: () => void; title: string; sub: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`text-left rounded-md border px-2.5 py-1.5 text-xs transition ${
        active ? "border-brand-cyan bg-brand-cyan-light/30" : "border-border hover:bg-secondary"
      }`}
    >
      <div className="font-semibold truncate">{title}</div>
      <div className="text-2xs text-muted-foreground">{sub}</div>
    </button>
  );
}
