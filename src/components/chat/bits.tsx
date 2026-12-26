"use client";

import type { ReactNode } from "react";
import { ArrowLeft, Users, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";

export function RoomAvatar({ kind, name, src, size = 40 }: { kind: "direct" | "group"; name: string; src?: string | null; size?: number }) {
  if (kind === "direct") return <Avatar name={name} src={src} size={size} />;
  return (
    <span className="inline-grid shrink-0 place-items-center rounded-full bg-primary/10 text-primary" style={{ width: size, height: size }} aria-hidden>
      <Users className="size-4" />
    </span>
  );
}

/** The top line of every screen in the panel: back, what this is, close. */
export function PanelHead({ onBack, onClose, children }: { onBack?: () => void; onClose: () => void; children: ReactNode }) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3">
      {onBack && (
        <button type="button" onClick={onBack} className="btn-icon shrink-0" aria-label="Back">
          <ArrowLeft className="size-4" />
        </button>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      <button type="button" onClick={onClose} className="btn-icon shrink-0" aria-label="Close chat">
        <X className="size-4" />
      </button>
    </header>
  );
}
