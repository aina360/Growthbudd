import { redirect } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { canViewComms } from "@/lib/comms/inbox-scope";
import { loadChatSubject } from "@/lib/comms/whatsapp-chat";
import { WhatsAppInbox } from "@/components/comms/WhatsAppInbox";
import type { WaChatRow } from "@/lib/comms/whatsapp-inbox";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function WhatsAppChatsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireSession();
  if (!canViewComms(session)) redirect("/dashboard");

  // A link to one chat (?c=investor:<id>) opens it even when it is older than
  // the list reaches — only for a client or lead this person may see.
  const [rawType, id] = ((await searchParams).c ?? "").split(":");
  const type = rawType === "investor" || rawType === "lead" ? rawType : null;
  let linked: WaChatRow | null = null;
  if (type && id && UUID.test(id)) {
    linked = await withTenant(session.tenantId, (tx) => loadChatSubject(tx, session, type, id))
      .then((s) => ({
        type: s.type, id, name: s.name, phone: s.phone,
        lastAt: new Date().toISOString(), lastDirection: "outbound" as const, lastStatus: "", preview: "", awaiting: false, unread: 0,
      }))
      .catch(() => null);
  }

  return (
    <div className="space-y-4">
      <PageHeaderCard title={<><MessageCircle className="size-6 text-muted-foreground" /> WhatsApp Chats</>} />
      <WhatsAppInbox linked={linked} />
    </div>
  );
}
