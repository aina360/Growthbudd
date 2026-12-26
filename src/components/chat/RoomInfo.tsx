"use client";

/** Who is in a chat, and what may be changed: a group's admins run it, everyone can mute or leave. */

import { useCallback, useEffect, useState } from "react";
import { Bell, BellOff, LogOut, MoreHorizontal, Pencil, UserPlus } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { confirmDialog, promptDialog } from "@/components/ui/ConfirmProvider";
import { notify } from "@/components/ui/Toast";
import { api, problem } from "@/lib/chat/client";
import type { ChatRoomDetail, RoomChange } from "@/lib/chat/rules";
import { PanelHead, RoomAvatar } from "./bits";
import { PeoplePicker } from "./PeoplePicker";

export function RoomInfo({ roomId, userId, onBack, onClose, onLeft, onChanged }: {
  roomId: string;
  userId: string;
  onBack: () => void;
  onClose: () => void;
  onLeft: () => void;
  onChanged: () => void;
}) {
  const [room, setRoom] = useState<ChatRoomDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [menu, setMenu] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<ChatRoomDetail>(`/rooms/${roomId}`).then(setRoom, (e) => setError(problem(e))), [roomId]);
  useEffect(() => { void load(); }, [load]);

  async function change(json: RoomChange): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setMenu(null);
    try {
      await api(`/rooms/${roomId}`, { method: "PATCH", json });
      if (json.action !== "leave") await load();
      onChanged();
      return true;
    } catch (e) {
      notify.error(problem(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!room) {
    return (
      <>
        <PanelHead onBack={onBack} onClose={onClose}><span /></PanelHead>
        <p className={`p-4 text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>{error ?? "Loading…"}</p>
      </>
    );
  }

  if (adding) {
    return (
      <>
        <PanelHead onBack={() => { setAdding(false); setChosen([]); }} onClose={onClose}><h2 className="truncate text-sm font-semibold">Add people</h2></PanelHead>
        <PeoplePicker chosen={chosen} exclude={room.members.map((m) => m.id)} disabled={busy}
          onPick={(p) => setChosen((c) => (c.includes(p.id) ? c.filter((x) => x !== p.id) : [...c, p.id]))} />
        <div className="shrink-0 border-t border-border p-3">
          <Button variant="primary" className="w-full" loading={busy} disabled={!chosen.length}
            onClick={async () => { if (await change({ action: "add", userIds: chosen })) { setAdding(false); setChosen([]); } }}>
            Add{chosen.length ? ` ${chosen.length}` : ""}
          </Button>
        </div>
      </>
    );
  }

  const isGroup = room.kind === "group";
  const other = room.members.find((m) => m.id !== userId);
  const row = "flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-secondary/60 disabled:opacity-60";

  return (
    <>
      <PanelHead onBack={onBack} onClose={onClose}><h2 className="truncate text-sm font-semibold">{isGroup ? "Group details" : "Chat details"}</h2></PanelHead>
      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        <div className="flex flex-col items-center gap-2 px-4 py-5 text-center">
          <RoomAvatar kind={room.kind} name={room.name} src={other?.avatarUrl} size={64} />
          <div className="flex max-w-full items-center gap-1">
            <span className="min-w-0 break-words text-base font-semibold">{room.name}</span>
            {room.canManage && (
              <button type="button" className="btn-icon shrink-0" aria-label="Rename group" disabled={busy}
                onClick={async () => {
                  const name = await promptDialog({ title: "Rename group", label: "Group name", defaultValue: room.name, maxLength: 80 });
                  if (name?.trim()) await change({ action: "rename", name: name.trim() });
                }}>
                <Pencil className="size-4" />
              </button>
            )}
          </div>
          {!isGroup && other && <span className="text-xs text-muted-foreground">{other.active ? other.role : "Not on team chat"}</span>}
        </div>

        <div className="border-y border-border">
          <button type="button" className={row} disabled={busy} onClick={() => void change({ action: "mute", muted: !room.muted })}>
            {room.muted ? <Bell className="size-4 text-muted-foreground" /> : <BellOff className="size-4 text-muted-foreground" />}
            {room.muted ? "Unmute" : "Mute"}
          </button>
          {isGroup && (
            <button type="button" className={`${row} text-destructive`} disabled={busy}
              onClick={async () => {
                if (!(await confirmDialog({ title: `Leave ${room.name}?`, message: "You will no longer see this group.", confirmLabel: "Leave", tone: "danger" }))) return;
                if (await change({ action: "leave" })) onLeft();
              }}>
              <LogOut className="size-4" /> Leave group
            </button>
          )}
        </div>

        {isGroup && (
          <>
            <div className="flex items-center justify-between px-4 pb-1 pt-4">
              <h3 className="text-xs font-semibold text-muted-foreground">{room.members.length} {room.members.length === 1 ? "person" : "people"}</h3>
              {room.canManage && <Button size="sm" icon={<UserPlus className="size-4" />} onClick={() => setAdding(true)}>Add</Button>}
            </div>
            <ul>
              {room.members.map((m) => (
                <li key={m.id} className="px-4 py-2">
                  <div className="flex items-center gap-3">
                    <Avatar name={m.name} src={m.avatarUrl} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{m.id === userId ? "You" : m.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{m.active ? m.role : "Not on team chat"}</span>
                    </span>
                    {m.isAdmin && <Badge tone="neutral">Admin</Badge>}
                    {room.canManage && m.id !== userId && (
                      <button type="button" className="btn-icon shrink-0" aria-label={`Options for ${m.name}`} aria-expanded={menu === m.id} onClick={() => setMenu(menu === m.id ? null : m.id)}>
                        <MoreHorizontal className="size-4" />
                      </button>
                    )}
                  </div>
                  {menu === m.id && (
                    <div className="mt-2 flex flex-wrap gap-2 pl-12">
                      {(m.active || m.isAdmin) && (
                        <Button size="sm" disabled={busy} onClick={() => void change({ action: "admin", userId: m.id, isAdmin: !m.isAdmin })}>{m.isAdmin ? "Remove as admin" : "Make admin"}</Button>
                      )}
                      <Button size="sm" variant="danger" disabled={busy}
                        onClick={async () => {
                          if (await confirmDialog({ title: `Remove ${m.name}?`, message: `${m.name} will no longer see this group.`, confirmLabel: "Remove", tone: "danger" })) await change({ action: "remove", userId: m.id });
                        }}>
                        Remove
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
}
