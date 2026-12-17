/**
 * NSE MF Invest follow-ups — automation on the events lib/nse/ writes:
 *
 *   nse.order_awaiting_client  placed 24 h ago, not authorised (lib/nse/reminders.ts)
 *   nse.payment_pending        payment asked for 24 h ago, not paid
 *   nse.payment_failed         NSE says the payment failed
 *   nse.order_rejected         NSE marked an order / SIP / STP / SWP invalid
 *   nse.mandate_approved       the client's bank approved a mandate
 *   nse.mandate_rejected       the bank or NSE rejected it
 *
 * Emails go through the editable "NSE — authorise your request" starter and
 * dispatch(), so consent and compliance checks apply as for any send. The RM
 * is told by notification, not a task: automatic task creation is switched
 * off at the firm's request (workflow/actions/create_task.ts), so a task step
 * would do nothing. Every recipe lands switched off, like the rest of the
 * library.
 */
import { e, graph, n } from "./_helpers";
import type { RecipeDef } from ".";

const RM_ONLY = { roles: [], users: [], subjectRm: true };
const CLIENT_NSE = "/dashboard/investors/{{subject.id}}#nse";

export const nseAuthorisationReminderRecipe: RecipeDef = {
  key: "nse_authorisation_reminder",
  name: "NSE order not authorised — remind the client",
  description:
    "When a client has not authorised an NSE order, SIP, STP or SWP within 24 hours, email them NSE's link again and tell their RM to call.",
  category: "operations",
  tags: ["nse", "orders", "reminder"],
  graph: graph({
    start: "trigger",
    nodes: [
      n("trigger", "trigger", { kind: "nse.order_awaiting_client", subjectType: "investor" }),
      n("email", "send_email", {
        templateKey: "nse_authorise",
        variables: { client_name: "subject.name", nse_link: "event.link", nse_what: "event.what" },
        category: "transactional",
        fromAddress: "record_owner",
      }),
      n("notify", "create_notification", {
        kind: "nse.order_awaiting_client",
        title: "Call {{subject.name}} to authorise their NSE {{event.what}}",
        body: "NSE is still waiting for the client's OTP. The link was emailed again; resend it from the client page if they cannot find it.",
        linkUrl: CLIENT_NSE,
        severity: "warning",
        audience: RM_ONLY,
      }),
      n("end", "end", {}),
    ],
    edges: [e("e0", "trigger", "email"), e("e1", "email", "notify"), e("e2", "notify", "end")],
  }),
};

export const nsePaymentReminderRecipe: RecipeDef = {
  key: "nse_payment_reminder",
  name: "NSE payment pending — remind the client",
  description: "When a purchase placed through NSE is still unpaid 24 hours after the payment was asked for, email the client the link again and remind their RM.",
  category: "operations",
  tags: ["nse", "payment", "reminder"],
  graph: graph({
    start: "trigger",
    nodes: [
      n("trigger", "trigger", { kind: "nse.payment_pending", subjectType: "investor" }),
      n("email", "send_email", {
        templateKey: "nse_authorise",
        variables: { client_name: "subject.name", nse_link: "event.link", nse_what: "event.what" },
        category: "transactional",
        fromAddress: "record_owner",
      }),
      n("notify", "create_notification", {
        kind: "nse.payment_pending",
        title: "{{subject.name}} has not paid for their NSE {{event.what}}",
        body: "The payment link was emailed again. NSE cancels an unpaid order at its cut-off.",
        linkUrl: CLIENT_NSE,
        severity: "warning",
        audience: RM_ONLY,
      }),
      n("end", "end", {}),
    ],
    edges: [e("e0", "trigger", "email"), e("e1", "email", "notify"), e("e2", "notify", "end")],
  }),
};

export const nsePaymentFailedRecipe: RecipeDef = {
  key: "nse_payment_failed",
  name: "NSE payment failed — RM follows up",
  description: "When NSE reports a failed payment for a purchase, alert the client's RM to retry it the same day.",
  category: "operations",
  tags: ["nse", "payment"],
  graph: graph({
    start: "trigger",
    nodes: [
      n("trigger", "trigger", { kind: "nse.payment_failed", subjectType: "investor" }),
      n("notify", "create_notification", {
        kind: "nse.payment_failed",
        title: "Payment failed: {{subject.name}}'s {{event.what}}",
        body: "NSE reported the payment as failed. Retry it today from the client's NSE panel, or place the order again.",
        linkUrl: CLIENT_NSE,
        severity: "critical",
        audience: RM_ONLY,
      }),
      n("end", "end", {}),
    ],
    edges: [e("e0", "trigger", "notify"), e("e1", "notify", "end")],
  }),
};

export const nseOrderRejectedRecipe: RecipeDef = {
  key: "nse_order_rejected",
  name: "NSE order rejected — RM follows up",
  description: "When NSE marks an order, SIP, STP or SWP invalid, alert the client's RM with NSE's reason.",
  category: "operations",
  tags: ["nse", "orders", "rejection"],
  graph: graph({
    start: "trigger",
    nodes: [
      n("trigger", "trigger", { kind: "nse.order_rejected", subjectType: "investor" }),
      n("notify", "create_notification", {
        kind: "nse.order_rejected",
        title: "NSE rejected {{subject.name}}'s order — {{event.scheme_name}}",
        body: "NSE's reason: {{event.reason}}. Correct it and place the order again from the client's NSE panel.",
        linkUrl: CLIENT_NSE,
        severity: "critical",
        audience: RM_ONLY,
      }),
      n("end", "end", {}),
    ],
    edges: [e("e0", "trigger", "notify"), e("e1", "notify", "end")],
  }),
};

export const nseMandateApprovedRecipe: RecipeDef = {
  key: "nse_mandate_approved",
  name: "NSE mandate approved — start the SIP",
  description: "When the client's bank approves a mandate registered on NSE, tell their RM so the SIP can be registered on it.",
  category: "operations",
  tags: ["nse", "mandate", "sip"],
  graph: graph({
    start: "trigger",
    nodes: [
      n("trigger", "trigger", { kind: "nse.mandate_approved", subjectType: "investor" }),
      n("notify", "create_notification", {
        kind: "nse.mandate_approved",
        title: "Mandate approved for {{subject.name}}",
        body: "The bank approved mandate {{event.mandate_id}}. Register the client's SIP on it from their NSE panel.",
        linkUrl: CLIENT_NSE,
        severity: "success",
        audience: RM_ONLY,
      }),
      n("end", "end", {}),
    ],
    edges: [e("e0", "trigger", "notify"), e("e1", "notify", "end")],
  }),
};

export const nseMandateRejectedRecipe: RecipeDef = {
  key: "nse_mandate_rejected",
  name: "NSE mandate rejected — RM follows up",
  description: "When a mandate registered on NSE is rejected, alert the client's RM with the reason so a new one can be set up.",
  category: "operations",
  tags: ["nse", "mandate", "rejection"],
  graph: graph({
    start: "trigger",
    nodes: [
      n("trigger", "trigger", { kind: "nse.mandate_rejected", subjectType: "investor" }),
      n("notify", "create_notification", {
        kind: "nse.mandate_rejected",
        title: "Mandate rejected — {{subject.name}}",
        body: "Reason given: {{event.remark}}. Check the bank details with the client and register a new mandate.",
        linkUrl: CLIENT_NSE,
        severity: "critical",
        audience: RM_ONLY,
      }),
      n("end", "end", {}),
    ],
    edges: [e("e0", "trigger", "notify"), e("e1", "notify", "end")],
  }),
};

export const NSE_RECIPES: RecipeDef[] = [
  nseAuthorisationReminderRecipe,
  nsePaymentReminderRecipe,
  nsePaymentFailedRecipe,
  nseOrderRejectedRecipe,
  nseMandateApprovedRecipe,
  nseMandateRejectedRecipe,
];
