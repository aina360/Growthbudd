/**
 * The Families list's built-in columns. A plain module on purpose: the server
 * page and the client table both read it, and the fields module beside it pulls
 * in database code the browser must not get.
 */
/** The built-in columns, in their default order. */
export const FAMILY_COLUMNS = [
  { key: "name", label: "Family", required: true },
  { key: "head", label: "Head" },
  { key: "rm", label: "RM" },
  { key: "members", label: "Members" },
  { key: "aum", label: "Combined AUM" },
  { key: "sip", label: "SIP / month" },
  { key: "nextReview", label: "Next review" },
  { key: "health", label: "Health" },
  { key: "actions", label: "Actions", required: true },
];
