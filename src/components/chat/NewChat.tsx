"use client";

/** Start a chat: tap a person, or name a group and tick its people. */

import { useState } from "react";
import { Users } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { notify } from "@/components/ui/Toast";
import { api, problem } from "@/lib/chat/client";
import { PanelHead } from "./bits";
import { PeoplePicker } from "./PeoplePicker";

export function NewChat({ onBack, onClose, onOpened }: { onBack: () => void; onClose: () => void; onOpened: (roomId: string) => void }) {
  const [group, setGroup] = useState(false);
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function start(json: unknown) {
    if (busy) return;
    setBusy(true);
    try {
      onOpened((await api<{ id: string }>("/rooms", { method: "POST", json })).id);
    } catch (e) {
      notify.error(problem(e));
      setBusy(false);
    }
  }

  return (
    <>
      <PanelHead onBack={group ? () => setGroup(false) : onBack} onClose={onClose}>
        <h2 className="truncate text-sm font-semibold">{group ? "New group" : "New chat"}</h2>
      </PanelHead>
      {group ? (
        <div className="shrink-0 px-3 pt-3">
          <label className="block">
            <span className="sr-only">Group name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Group name" className="input-base" autoFocus />
          </label>
        </div>
      ) : (
        <button type="button" onClick={() => setGroup(true)} className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-3 text-left text-sm font-medium hover:bg-secondary/60">
          <span className="grid size-9 place-items-center rounded-full bg-primary/10 text-primary"><Users className="size-4" /></span>
          New group
        </button>
      )}
      <PeoplePicker
        chosen={group ? chosen : undefined}
        disabled={busy}
        onPick={(p) => (group ? setChosen((c) => (c.includes(p.id) ? c.filter((x) => x !== p.id) : [...c, p.id])) : void start({ kind: "direct", userId: p.id }))}
      />
      {group && (
        <div className="shrink-0 border-t border-border p-3">
          <Button variant="primary" className="w-full" loading={busy} disabled={!name.trim() || !chosen.length} onClick={() => void start({ kind: "group", name, userIds: chosen })}>
            Create group{chosen.length ? ` (${chosen.length + 1})` : ""}
          </Button>
        </div>
      )}
    </>
  );
}
