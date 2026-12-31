/** The plain frame of a page a client opens from a private link: the firm's name, the content, the privacy notice. */

import type { ReactNode } from "react";
import { PrivacyNoticeLink } from "@/components/privacy/PrivacyNoticeLink";

export function PublicLinkShell({ firm, tenantId, children }: { firm: string; tenantId: string | null; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-secondary">
      {firm && <header className="border-b bg-white"><div className="mx-auto max-w-2xl px-4 py-3 font-semibold">{firm}</div></header>}
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-6">{children}</main>
      {tenantId && <footer className="mx-auto max-w-2xl px-4 py-6 text-center text-xs text-muted-foreground"><PrivacyNoticeLink tenantId={tenantId} firmName={firm} /></footer>}
    </div>
  );
}

/** One short message in place of the page. */
export function PublicLinkMessage({ title, text }: { title: string; text?: string }) {
  return (
    <div className="mx-auto mt-10 max-w-md rounded-lg bg-white p-6 text-center shadow" role="status">
      <h1 className="text-lg font-semibold">{title}</h1>
      {text && <p className="mt-2 text-sm text-muted-foreground">{text}</p>}
    </div>
  );
}
