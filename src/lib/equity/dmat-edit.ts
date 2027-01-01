/**
 * What the Edit DMAT account window sends: only what was changed, so saving a
 * broker never re-links the client (which would mark Demat "Held with us" and
 * win an open demat opportunity again). Pure — no DB, no "use client".
 */

export type DmatRow = {
  investorId?: string | null;
  clientName: string;
  rmId?: string | null;
  broker: string | null;
  dmatNumber: string | null;
  openedDate: string;
  closedDate: string | null;
  status: string;
};

/** The RM choice that means "whoever looks after the client just picked". */
export const CLIENT_RM = "client";

export type DmatDraft = {
  investorId: string | null;
  clientName: string;
  rmId: string;
  broker: string;
  dmatNumber: string;
  openedDate: string;
  closedDate: string;
  status: string;
};

export function dmatDraft(a: DmatRow): DmatDraft {
  return {
    investorId: a.investorId ?? null,
    clientName: a.clientName,
    rmId: a.rmId ?? "",
    broker: a.broker ?? "",
    dmatNumber: a.dmatNumber ?? "",
    openedDate: a.openedDate,
    closedDate: a.closedDate ?? "",
    status: a.status,
  };
}

/** Why the draft cannot be saved, or null. */
export function dmatProblem(d: DmatDraft): string | null {
  if (!d.investorId && !d.clientName.trim()) return "Pick a client or type the account holder's name.";
  if (!d.openedDate) return "Enter the date the account was opened.";
  if (d.status === "closed" && !d.closedDate) return "Enter the date the account was closed.";
  if (d.status === "closed" && d.closedDate < d.openedDate) return "The closing date is before the opening date.";
  return null;
}

export function dmatPatch(a: DmatRow, d: DmatDraft): Record<string, string | null> {
  const was = dmatDraft(a);
  const patch: Record<string, string | null> = {};
  if (d.investorId !== was.investorId) patch.investorId = d.investorId;
  // A linked client's name comes from the client.
  if (!d.investorId && d.clientName.trim() !== was.clientName) patch.clientName = d.clientName.trim();
  if (d.rmId !== CLIENT_RM && d.rmId !== was.rmId) patch.rmId = d.rmId || null;
  if (d.broker.trim() !== was.broker) patch.broker = d.broker.trim() || null;
  if (d.dmatNumber.trim() !== was.dmatNumber) patch.dmatNumber = d.dmatNumber.trim() || null;
  if (d.openedDate !== was.openedDate) patch.openedDate = d.openedDate;
  if (d.status !== was.status) patch.status = d.status;
  // An account that is open again has no closing date, or the MIS leaves it out of the active count.
  const closed = d.status === "closed" ? d.closedDate : "";
  if (closed !== was.closedDate) patch.closedDate = closed || null;
  return patch;
}
