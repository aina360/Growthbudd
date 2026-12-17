/**
 * Send NSE's authorisation link to the client through the CRM's own
 * messaging (dispatch()), so consent, the compliance gate, quotas and the
 * communications log all apply — the same funnel as every other message.
 *
 * Email uses the firm's "nse_authorise" template (provisioned approved on
 * first use, editable like any template). WhatsApp uses an approved template
 * the firm has whose key or name mentions NSE / authorise; without one it
 * sends free text, which WhatsApp only delivers inside the client's 24-hour
 * window — so a wa.me link is always handed back for the RM to send by hand.
 */

import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { templates, templateVersions } from "@/db/schema";
import { investors } from "@/db/schema/investors";
import { nseMandates, nseOrders, nseUccRegistrations } from "@/db/schema/nse";
import { dispatch } from "@/lib/comms/pipeline";
import { dispatchFailureMessage } from "@/lib/comms/dispatch-messages";
import { nameAndLinkVariables, pickTemplateRow } from "@/lib/comms/template-variables";
import { ensureStarterTemplate } from "@/lib/templates/ensure";
import { mandateLink } from "./service";

export type NseLinkTarget = { kind: "order" | "mandate" | "ucc"; id: string };
export type NseLinkResult =
  | { ok: true; sent: boolean; message: string; waMeUrl: string | null }
  | { ok: false; error: string; status?: number };

const WHAT: Record<string, string> = {
  purchase: "purchase order",
  redemption: "redemption request",
  xsip: "SIP registration",
  switch: "switch request",
  stp: "STP registration",
  swp: "SWP registration",
  mandate: "bank mandate",
  ucc: "NSE account details",
};

export async function sendNseLink(
  tenantId: string,
  userId: string,
  target: NseLinkTarget,
  channel: "email" | "whatsapp"
): Promise<NseLinkResult> {
  // A mandate keeps no link: ask NSE for it first, outside any transaction.
  let mandateUrl: string | null = null;
  if (target.kind === "mandate") {
    const l = await mandateLink(tenantId, target.id);
    if (!l.ok) return { ok: false, error: l.error, status: l.status };
    mandateUrl = l.link;
  }
  return withTenant(
    tenantId,
    async (tx): Promise<NseLinkResult> => {
      let investorId: string | null = null;
      let link: string | null = null;
      let what = "";
      if (target.kind === "order") {
        const [o] = await tx.select().from(nseOrders).where(and(eq(nseOrders.id, target.id), eq(nseOrders.tenantId, tenantId))).limit(1);
        if (!o) return { ok: false, error: "Order not found", status: 404 };
        investorId = o.investorId;
        // Once the payment is set, NSE's payment link (method and bank chosen) is the one the client needs.
        const payLink = o.paymentLink && (o.paymentStatus === "requested" || o.paymentStatus === "pending") ? o.paymentLink : null;
        link = payLink ?? o.authLink;
        what = payLink ? "order and payment" : WHAT[o.kind] ?? "request";
      } else if (target.kind === "mandate") {
        const [m] = await tx.select().from(nseMandates).where(and(eq(nseMandates.id, target.id), eq(nseMandates.tenantId, tenantId))).limit(1);
        if (!m) return { ok: false, error: "Mandate not found", status: 404 };
        investorId = m.investorId;
        link = mandateUrl;
        what = WHAT.mandate;
      } else {
        const [r] = await tx.select().from(nseUccRegistrations).where(and(eq(nseUccRegistrations.id, target.id), eq(nseUccRegistrations.tenantId, tenantId))).limit(1);
        if (!r) return { ok: false, error: "Registration not found", status: 404 };
        investorId = r.investorId;
        link = r.authLink;
        what = WHAT.ucc;
      }
      if (!link) return { ok: false, error: "NSE has not given a link for this yet. Use Get link first.", status: 400 };
      if (!investorId) return { ok: false, error: "This is not linked to a client.", status: 400 };
      const [c] = await tx
        .select({ id: investors.id, name: investors.name, email: investors.email, phone: investors.phone, whatsappPhone: investors.whatsappPhone })
        .from(investors)
        .where(and(eq(investors.id, investorId), eq(investors.tenantId, tenantId)))
        .limit(1);
      if (!c) return { ok: false, error: "Client not found", status: 404 };
      const firstName = c.name.split(/\s+/)[0] ?? c.name;
      const waText = `Hi ${firstName}, please authorise your ${what} on NSE: ${link}`;
      const phone = (c.whatsappPhone || c.phone || "").replace(/[^\d]/g, "");
      const waMeUrl = phone ? `https://wa.me/${phone.length === 10 ? `91${phone}` : phone}?text=${encodeURIComponent(waText)}` : null;

      const key = `nse-link:${target.kind}:${target.id}:${link.slice(-24)}`;
      let r;
      try {
        if (channel === "email") {
          if (!c.email) return { ok: false, error: "The client has no email address.", status: 400 };
          await ensureStarterTemplate(tx, tenantId, userId, "nse_authorise");
          r = await dispatch(tx, {
            tenantId,
            channel: "email",
            templateKey: "nse_authorise",
            recipient: c.email,
            variables: { client_name: firstName, nse_link: link, nse_what: what },
            category: "transactional",
            investorId: c.id,
            actorUserId: userId,
            idempotencyKey: `${key}:email`,
          } as Parameters<typeof dispatch>[1]);
        } else {
          if (!phone) return { ok: false, error: "The client has no mobile number.", status: 400 };
          const rows = await tx
            .select({ key: templates.key, name: templates.name, locale: templates.locale, vars: templateVersions.variables })
            .from(templates)
            .innerJoin(templateVersions, eq(templateVersions.id, templates.currentVersionId))
            .where(and(eq(templates.tenantId, tenantId), eq(templates.channel, "whatsapp"), eq(templates.status, "approved")));
          const tmpl = pickTemplateRow(rows.filter((t) => /nse|authori[sz]/i.test(`${t.key} ${t.name}`)));
          r = await dispatch(tx, {
            tenantId,
            channel: "whatsapp",
            ...(tmpl
              ? { templateKey: tmpl.key, locale: tmpl.locale, variables: nameAndLinkVariables(tmpl.vars as { key?: string }[], { name: firstName, link }) }
              : { freeformText: waText, variables: {} }),
            recipient: c.whatsappPhone || c.phone || "",
            category: "utility",
            investorId: c.id,
            actorUserId: userId,
            idempotencyKey: `${key}:wa`,
          } as Parameters<typeof dispatch>[1]);
        }
      } catch (e) {
        return { ok: true, sent: false, message: `Not sent: ${String((e as Error)?.message ?? e).slice(0, 160)}`, waMeUrl };
      }

      const sent = r.status === "sent" || r.status === "queued";
      if (sent && target.kind === "order") {
        await tx.update(nseOrders).set({ linkSentAt: new Date(), updatedAt: new Date() }).where(eq(nseOrders.id, target.id));
      }
      return {
        ok: true,
        sent,
        message: sent ? (channel === "email" ? "Emailed to the client." : "Sent on WhatsApp.") : dispatchFailureMessage(r, channel),
        waMeUrl,
      };
    },
    { userId }
  );
}
