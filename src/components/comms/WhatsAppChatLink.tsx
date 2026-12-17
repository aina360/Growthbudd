"use client";

/**
 * A WhatsApp launcher beside a client or lead: with the firm's WhatsApp
 * (Vartify) on, it opens the CRM chat (WhatsAppChatHost); otherwise it is the
 * plain link it always was (the RM's own WhatsApp) — or nothing, when no
 * fallback link is given.
 */

import { useEffect, useState, type ReactNode } from "react";
import { openWhatsAppChat, whatsappChatEnabled, type WaChatTarget } from "@/lib/comms/whatsapp-chat-open";

export function WhatsAppChatLink({
  target,
  fallbackHref,
  fallbackAttrs,
  className,
  title = "WhatsApp chat",
  ariaLabel,
  children,
}: {
  target: WaChatTarget;
  /** The wa.me link to keep when the chat is off. None → render nothing. */
  fallbackHref?: string | null;
  /** Extra attributes for the fallback link (the contact-log prompt's data-*). */
  fallbackAttrs?: Record<string, string>;
  className?: string;
  title?: string;
  ariaLabel?: string;
  children: ReactNode;
}) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    void whatsappChatEnabled().then((v) => live && setOn(v));
    return () => { live = false; };
  }, []);

  if (on && target.phone) {
    return (
      <button type="button" onClick={() => openWhatsAppChat(target)} className={className} title={title} aria-label={ariaLabel ?? title}>
        {children}
      </button>
    );
  }
  if (!fallbackHref) return null;
  return (
    <a {...fallbackAttrs} href={fallbackHref} target="_blank" rel="noopener noreferrer" className={className} title={title} aria-label={ariaLabel}>
      {children}
    </a>
  );
}
