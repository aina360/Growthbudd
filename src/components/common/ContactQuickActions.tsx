"use client";

/**
 * ContactQuickActions — inline click-to-message icons (Sanchay parity).
 *
 * Renders compact WhatsApp / SMS / Email / Call launchers next to a phone or
 * email anywhere in the app (list rows, detail headers, the Celebrations
 * worklist). These open the RM's *own* WhatsApp / dialer / mail client with a
 * pre-filled message — a personal, compliance-safe touch that does NOT consume
 * our WhatsApp (Vartify) template quota. For templated/bulk sends, use the comms
 * pipeline instead.
 *
 * Drop-in:
 *   <ContactQuickActions phone={i.phone} email={i.email} message={`Hi ${i.name},`} />
 *
 * Pass `logFor` (the client or lead) and a tap also asks "How did it go?" and
 * logs the touchpoint in one more tap (ActivityLauncher, lib/activities/contact-log).
 *
 * With the firm's WhatsApp (Vartify) connected, the WhatsApp icon beside a
 * client or lead (`logFor`) opens the CRM's own chat with them instead
 * (WhatsAppChatHost) — the conversation is recorded there, so no log prompt.
 */

import { useEffect, useState } from "react";
import { MessageCircle, MessageSquare, Mail, Phone } from "lucide-react";
import { openWhatsAppChat, whatsappChatEnabled } from "@/lib/comms/whatsapp-chat-open";
import { contactLogAttrs, type ContactLogSubject } from "@/lib/activities/contact-log";

/** Keep digits only; assume a bare 10-digit number is Indian (+91) for wa.me. */
function waNumber(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  return digits;
}

export function ContactQuickActions({
  phone,
  email,
  message,
  subject,
  size = 14,
  className = "",
  show = ["whatsapp", "sms", "email", "call"],
  logFor,
}: {
  phone?: string | null;
  email?: string | null;
  message?: string;
  subject?: string;
  size?: number;
  className?: string;
  show?: Array<"whatsapp" | "sms" | "email" | "call">;
  /** The client / lead this contact is with — enables the one-tap log prompt. */
  logFor?: ContactLogSubject | null;
}) {
  const hasPhone = !!phone && phone.replace(/\D/g, "").length >= 7;
  const hasEmail = !!email && email.includes("@");
  const enc = (s?: string) => encodeURIComponent(s ?? "");
  // Don't let a click bubble to a row-level <Link>/navigation.
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const log = contactLogAttrs(logFor);
  const cls = "inline-grid place-items-center size-6 rounded hover:bg-secondary text-muted-foreground transition-colors";
  const waCls = `${cls} hover:text-emerald-600`;
  const [chat, setChat] = useState(false);
  const wantsWa = show.includes("whatsapp");
  useEffect(() => {
    if (!logFor?.id || !wantsWa) return;
    let live = true;
    void whatsappChatEnabled().then((on) => live && setChat(on));
    return () => { live = false; };
  }, [logFor?.id, wantsWa]);

  return (
    <span className={`inline-flex items-center gap-0.5 ${className}`} onClick={stop}>
      {show.includes("whatsapp") && hasPhone && chat && logFor && (
        <button
          type="button"
          onClick={() => openWhatsAppChat({ ...logFor, phone })}
          className={waCls}
          title="WhatsApp chat"
          aria-label="WhatsApp chat"
        >
          <MessageCircle style={{ width: size, height: size }} />
        </button>
      )}
      {show.includes("whatsapp") && hasPhone && !(chat && logFor) && (
        <a
          {...log}
          href={`https://wa.me/${waNumber(phone!)}${message ? `?text=${enc(message)}` : ""}`}
          target="_blank"
          rel="noopener noreferrer"
          className={waCls}
          title="WhatsApp"
          aria-label="WhatsApp"
        >
          <MessageCircle style={{ width: size, height: size }} />
        </a>
      )}
      {show.includes("sms") && hasPhone && (
        <a
          {...log}
          href={`sms:${phone}${message ? `?body=${enc(message)}` : ""}`}
          className={`${cls} hover:text-blue-600`}
          title="SMS"
          aria-label="SMS"
        >
          <MessageSquare style={{ width: size, height: size }} />
        </a>
      )}
      {show.includes("email") && hasEmail && (
        <a
          {...log}
          href={`mailto:${email}${subject || message ? `?subject=${enc(subject)}&body=${enc(message)}` : ""}`}
          className={`${cls} hover:text-violet-600`}
          title="Email"
          aria-label="Email"
        >
          <Mail style={{ width: size, height: size }} />
        </a>
      )}
      {show.includes("call") && hasPhone && (
        <a
          {...log}
          href={`tel:${phone}`}
          className={`${cls} hover:text-foreground`}
          title="Call"
          aria-label="Call"
        >
          <Phone style={{ width: size, height: size }} />
        </a>
      )}
    </span>
  );
}
