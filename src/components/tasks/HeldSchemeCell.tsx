"use client";

/**
 * The request table's scheme cell for a request about something the client
 * already has (lib/tasks/held-schemes): a list of their own schemes, each with
 * its folio. The Scheme Master search stays one click away, and is what shows
 * when there is nothing on record for them.
 */

import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/Select";
import { formatDate, formatMoney } from "@/lib/format";
import { matchHeld, type HeldKind, type HeldScheme, type HeldSchemes } from "@/lib/tasks/held-schemes";

export type HeldState = HeldSchemes | "error" | undefined;

/** Each member's lists, fetched once, when a row first needs them. */
export function useHeldSchemes(investorIds: string[]): Record<string, HeldState> {
  const [byId, setById] = useState<Record<string, HeldState>>({});
  const asked = useRef(new Set<string>());
  const wanted = [...new Set(investorIds.filter(Boolean))].join(",");
  useEffect(() => {
    for (const id of wanted.split(",")) {
      if (!id || asked.current.has(id)) continue;
      asked.current.add(id);
      fetch(`/api/investors/${id}/held-schemes`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((j: HeldSchemes) => setById((m) => ({ ...m, [id]: j })))
        .catch(() => setById((m) => ({ ...m, [id]: "error" })));
    }
  }, [wanted]);
  return byId;
}

const NOTHING: Record<HeldKind, string> = {
  holding: "No holdings on record",
  sip: "No running SIP on record",
  rejected_sip: "No SIP on record",
};

const CHOOSE: Record<HeldKind, string> = {
  holding: "Choose from their holdings…",
  sip: "Choose from their SIPs…",
  rejected_sip: "Choose their SIP…",
};

function detail(o: HeldScheme, kind: HeldKind): string {
  const money = o.amount != null ? formatMoney(o.amount) : "";
  return [
    o.folio ? `Folio ${o.folio}` : "No folio on record",
    kind === "holding" ? o.amcName : [money, o.frequency?.replace(/_/g, "-")].filter(Boolean).join(" "),
    o.date ? `rejected ${formatDate(o.date)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function HeldSchemeCell({
  kind,
  clientPicked,
  held,
  schemeName,
  folio,
  row,
  onPick,
  onClear,
  search,
  label,
}: {
  kind: HeldKind;
  clientPicked: boolean;
  held: HeldState;
  schemeName: string;
  folio: string;
  row: number;
  onPick: (o: HeldScheme) => void;
  /** Forget the row's scheme and folio (going back to their own list). */
  onClear: () => void;
  /** The ordinary Scheme Master search for this row. */
  search: React.ReactNode;
  /** "From scheme" on a switch / STP row, which has a second scheme under it. */
  label?: string;
}) {
  const [other, setOther] = useState(false);
  const options = held && held !== "error" ? held[kind] : [];
  const index = matchHeld(options, schemeName, folio);
  // Once on the search (a template's scheme, say), stay there while they retype it.
  const unlisted = !!options.length && !!schemeName && index < 0;
  useEffect(() => {
    if (unlisted) setOther(true);
  }, [unlisted]);

  const heading = label ? <div className="mb-0.5 text-2xs text-muted-foreground">{label}</div> : null;

  if (clientPicked && held === undefined) {
    return (
      <div>
        {heading}
        <p className="px-1 py-1.5 text-2xs text-muted-foreground">Loading their schemes…</p>
      </div>
    );
  }

  // A scheme that is not on their list (a template, "search all") keeps the search.
  if (other || !options.length || unlisted) {
    return (
      <div className="space-y-1">
        {search}
        {options.length ? (
          <button
            type="button"
            className="text-2xs font-medium text-primary hover:underline"
            onClick={() => {
              setOther(false);
              onClear();
            }}
          >
            Show their schemes
          </button>
        ) : (
          <p className="text-2xs text-muted-foreground">
            {!clientPicked ? "Pick the client to see their schemes." : held === "error" ? "Their schemes could not be loaded." : `${NOTHING[kind]} — searching all schemes.`}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-1">
      {heading}
      <Select
        size="sm"
        searchable
        searchPlaceholder="Search their schemes…"
        placeholder={CHOOSE[kind]}
        menuMaxWidth={460}
        value={index >= 0 ? String(index) : ""}
        onChange={(v) => {
          const o = options[Number(v)];
          if (o) onPick(o);
        }}
        options={options.map((o, i) => ({ value: String(i), label: o.schemeName, hint: detail(o, kind) }))}
        ariaLabel={`Row ${row + 1} scheme`}
      />
      {/* A scheme name is never cut off: repeated in full once picked. */}
      {index >= 0 && <p className="break-words text-2xs text-muted-foreground">{options[index].schemeName}</p>}
      <button
        type="button"
        className="text-2xs font-medium text-primary hover:underline"
        onClick={() => {
          setOther(true);
          onClear();
        }}
      >
        Not listed? Search all schemes
      </button>
    </div>
  );
}
