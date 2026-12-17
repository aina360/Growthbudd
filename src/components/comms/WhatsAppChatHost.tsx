"use client";

/**
 * The pop-up WhatsApp chat — one per page, opened by `openWhatsAppChat`
 * (lib/comms/whatsapp-chat-open.ts) from the WhatsApp icons beside a client or
 * lead. The same chat as the record's WhatsApp section (WhatsAppRelatedList),
 * in a side panel, so an RM can answer without leaving the list they are on.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, MessageCircle } from "lucide-react";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/Sheet";
import { WhatsAppRelatedList } from "./WhatsAppRelatedList";
import { OPEN_WA_CHAT_EVENT, type WaChatTarget } from "@/lib/comms/whatsapp-chat-open";

function waMe(phone: string): string {
  const d = phone.replace(/\D/g, "");
  return d.length === 10 ? `91${d}` : d.length === 11 && d.startsWith("0") ? `91${d.slice(1)}` : d;
}

export function WhatsAppChatHost() {
  const [target, setTarget] = useState<WaChatTarget | null>(null);

  useEffect(() => {
    const on = (e: Event) => setTarget((e as CustomEvent<WaChatTarget>).detail);
    window.addEventListener(OPEN_WA_CHAT_EVENT, on);
    return () => window.removeEventListener(OPEN_WA_CHAT_EVENT, on);
  }, []);

  const href = target ? (target.type === "investor" ? `/dashboard/investors/${target.id}` : `/dashboard/leads/${target.id}`) : "#";

  return (
    <Sheet open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
      <SheetContent side="right" className="flex w-[min(100vw,30rem)] flex-col gap-3 overflow-hidden p-4">
        {target && (
          <>
            <div className="pr-10">
              <SheetTitle className="flex items-center gap-2 text-base font-semibold">
                <MessageCircle className="size-4 shrink-0 text-emerald-600" />
                <Link href={href} onClick={() => setTarget(null)} className="min-w-0 truncate hover:underline">
                  {target.name}
                </Link>
              </SheetTitle>
              <SheetDescription className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                {target.phone && <span>{target.phone}</span>}
                {target.phone && (
                  <a href={`https://wa.me/${waMe(target.phone)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-foreground">
                    Open in my WhatsApp <ExternalLink className="size-3" />
                  </a>
                )}
              </SheetDescription>
            </div>
            <div className="min-h-0 flex-1">
              <WhatsAppRelatedList key={`${target.type}:${target.id}`} entityType={target.type} entityId={target.id} entityName={target.name} entityPhone={target.phone} fill />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
