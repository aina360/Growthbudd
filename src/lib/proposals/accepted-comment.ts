/**
 * The words of the comment left on a proposal's task when it is accepted.
 * Pure — the database half is ./accepted-tasks.
 */

/** Who recorded the acceptance. */
export type AcceptedBy =
  /** The client, through their proposal link. */
  | { via: "client"; signatureName?: string | null }
  /** A person in the CRM, for the client (in person, by phone). */
  | { via: "staff"; userName: string | null }
  /** A firm's own workflow rule. */
  | { via: "rule" };

export type AcceptedComment = {
  proposalNumber: string;
  at: Date;
  by: AcceptedBy;
  client: { name: string | null; email: string | null; pan: string | null };
  /** Set only when the client took some of the recommendations, not all. */
  partial?: { accepted: string[]; total: number } | null;
};

/** "16 Dec 2026 at 3:45 pm", in India. */
export function indiaDateTime(at: Date): string {
  const part = (o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", ...o }).format(at);
  const date = part({ day: "numeric", month: "short", year: "numeric" });
  const time = part({ hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase();
  return `${date} at ${time}`;
}

export function acceptedComment(c: AcceptedComment): string {
  const when = `${indiaDateTime(c.at)} (IST)`;
  const word = c.partial ? "partly accepted" : "accepted";
  const first =
    c.by.via === "client"
      ? `Proposal ${c.proposalNumber} was ${word} by the client on ${when}, through the proposal link.`
      : c.by.via === "staff"
        ? `Proposal ${c.proposalNumber} was marked ${word} on ${when} by ${c.by.userName?.trim() || "a team member"} on behalf of the client.`
        : `Proposal ${c.proposalNumber} was marked ${word} on ${when} by a workflow rule on behalf of the client.`;

  const lines = [
    first,
    `Client: ${c.client.name?.trim() || "Not on record"}`,
    `Email: ${c.client.email?.trim() || "Not on record"}`,
    `PAN: ${c.client.pan || "Not on record"}`,
  ];
  if (c.by.via === "client" && c.by.signatureName?.trim()) lines.push(`Signed as: ${c.by.signatureName.trim()}`);
  if (c.partial) {
    const names = c.partial.accepted.length ? `: ${c.partial.accepted.join(", ")}` : "";
    lines.push(`Accepted ${c.partial.accepted.length} of ${c.partial.total} recommendations${names}`);
  }
  return lines.join("\n");
}
