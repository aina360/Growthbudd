"use client";

import { Plus, Trash2, X } from "lucide-react";
import { cellText } from "@/lib/insurance/extra-fields";
import { memberName } from "@/lib/insurance/insured-members";
import {
  addOptionalCover, asksCoverSum, coverLinesOf, memberIndexOf, removeOptionalCover,
  renameOptionalCover, setCoverLine, setOptionalCover, splitOptionalCovers,
} from "@/lib/insurance/member-covers";
import { coverCell } from "@/lib/insurance/optional-covers";

type Row = Record<string, unknown>;

export type MemberField = {
  key: string;
  label: string;
  /** Draws the box itself, instead of a text box. */
  render?: (row: Row, index: number) => React.ReactNode;
};

const COVER_FIELDS = [
  ["cover", "Cover"],
  ["sumInsured", "Cover sum insured"],
  ["cb", "CB"],
  ["cbAmount", "CB amount"],
  ["limit", "Limit / notes"],
] as const;

const caption = "block text-2xs text-muted-foreground mb-0.5";
const heading = "text-2xs font-medium uppercase tracking-wide text-muted-foreground";

/**
 * One card per insured member holding everything about them: who they are, their
 * sum insured and cover lines, and their optional covers — so a member is added
 * once. An optional cover is named once, for every member.
 */
export function MemberDetailCards({
  members, fields, individual, coverLines, optionalCovers,
  onMembers, onAdd, onRemove, onCoverLines, onOptionalCovers,
}: {
  members: Row[];
  fields: MemberField[];
  individual: boolean;
  coverLines: Row[];
  optionalCovers: Row[];
  onMembers: (rows: Row[]) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
  onCoverLines: (rows: Row[]) => void;
  onOptionalCovers: (rows: Row[]) => void;
}) {
  const names = members.map(memberName);
  const optional = splitOptionalCovers(optionalCovers, names);
  const update = (i: number, key: string, value: string) =>
    onMembers(members.map((r, idx) => (idx === i ? { ...r, [key]: value } : r)));

  return (
    <div className="space-y-3">
      {members.length === 0 && (
        <p className="text-xs text-muted-foreground">No members yet — add one, or upload a policy PDF to auto-fill.</p>
      )}

      {members.map((m, i) => {
        const name = names[i];
        const first = memberIndexOf(names, name);
        const lines = coverLinesOf(coverLines, names, i);
        // A line to type into without pressing "Add" first.
        const shown: { line?: Row; at: number | null }[] = lines.length ? lines : [{ at: null }];
        const mine = optional.byMember.get(i);
        return (
          <div key={i} data-member-card className="rounded-lg border p-3 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">Member {i + 1}{name ? ` — ${name}` : ""}</span>
              <button type="button" onClick={() => onRemove(i)} className="btn-icon text-muted-foreground hover:text-rose-600" aria-label={`Remove member ${i + 1}`}>
                <Trash2 className="size-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {fields.map((f) =>
                f.render ? (
                  <div key={f.key} className={f.key === "name" ? "col-span-2" : ""}>
                    <span className={caption}>{f.label}</span>
                    {f.render(m, i)}
                  </div>
                ) : (
                  <label key={f.key} className="block">
                    <span className={caption}>{f.label}</span>
                    <input value={cellText(m[f.key])} onChange={(e) => update(i, f.key, e.target.value)} className="input-base text-xs py-1" />
                  </label>
                ),
              )}
            </div>

            {!name ? (
              <p className="text-xs text-muted-foreground">Choose the member to enter their cover details.</p>
            ) : first !== i ? (
              <p className="text-xs text-muted-foreground">Same name as member {first + 1} — the cover details are entered there.</p>
            ) : (
              <>
                <div className="space-y-2">
                  <p className={heading}>Sum insured &amp; cover details</p>
                  {shown.map(({ line, at }, n) => (
                    <div key={n} className="flex items-end gap-2">
                      <div className="grid flex-1 grid-cols-2 md:grid-cols-5 gap-2">
                        {COVER_FIELDS.filter(([key]) => key !== "sumInsured" || asksCoverSum(individual, n, line, m)).map(([key, label]) => (
                          <label key={key} className="block">
                            <span className={caption}>{label}</span>
                            <input
                              value={cellText(line?.[key])}
                              onChange={(e) => onCoverLines(setCoverLine(coverLines, at, name, key, e.target.value))}
                              className="input-base text-xs py-1"
                            />
                          </label>
                        ))}
                      </div>
                      {lines.length > 0 && (
                        <button type="button" onClick={() => onCoverLines(coverLines.filter((_, idx) => idx !== at))} className="btn-icon text-muted-foreground hover:text-rose-600" aria-label={`Remove cover line ${n + 1} of ${name}`}>
                          <X className="size-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  {lines.length > 0 && (
                    <button type="button" onClick={() => onCoverLines([...coverLines, { memberName: name }])} className="text-xs text-brand-cyan-deep hover:underline inline-flex items-center gap-1 min-h-6">
                      <Plus className="size-3.5" /> Another cover for this member
                    </button>
                  )}
                </div>

                {optional.covers.length > 0 && (
                  <div className="space-y-2">
                    <p className={heading}>Optional covers — sum insured</p>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                      {optional.covers.map((c, n) => (
                        <label key={n} className="block">
                          <span className={caption}>{c}</span>
                          <input
                            value={coverCell(mine?.[c])}
                            onChange={(e) => onOptionalCovers(setOptionalCover(optionalCovers, names, i, c, e.target.value))}
                            className="input-base text-xs py-1"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}

      <button type="button" onClick={onAdd} className="btn-ghost text-xs inline-flex items-center gap-1">
        <Plus className="size-3.5" /> Add member
      </button>

      {(members.length > 0 || optional.covers.length > 0) && (
        <div className="space-y-2 rounded-lg bg-secondary/60 p-3">
          <p className={heading}>Optional covers on this policy — name each once, for every member</p>
          <div className="flex flex-wrap items-center gap-2">
            {optional.covers.map((c) => (
              <span key={c} className="inline-flex items-center gap-1">
                <input
                  defaultValue={c}
                  aria-label={`Optional cover name: ${c}`}
                  onBlur={(e) => {
                    const next = renameOptionalCover(optionalCovers, c, e.target.value);
                    if (next === optionalCovers) e.target.value = c;
                    else onOptionalCovers(next);
                  }}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                  className="input-base text-xs py-1 w-48"
                />
                <button type="button" onClick={() => onOptionalCovers(removeOptionalCover(optionalCovers, c))} className="btn-icon text-muted-foreground hover:text-rose-600" aria-label={`Remove optional cover ${c}`}>
                  <X className="size-3.5" />
                </button>
              </span>
            ))}
            <button
              type="button"
              disabled={!names.some(Boolean)}
              onClick={() => onOptionalCovers(addOptionalCover(optionalCovers, names))}
              className="text-xs text-brand-cyan-deep hover:underline inline-flex items-center gap-1 min-h-6 disabled:opacity-50"
            >
              <Plus className="size-3.5" /> Add optional cover
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
