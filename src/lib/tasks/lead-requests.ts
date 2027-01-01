/**
 * Request tasks for a lead (firm flag `taskLeadRequests`) and a status on
 * Non-financial rows (`taskServiceRowStatus`) — We Care Freedom Wealth,
 * 2027-01-01. Pure; safe for server and client.
 *
 * A lead is not a client yet, so its rows are for nobody in the client master:
 * `investorId` is "" and `investorName` the lead's name. They book no Business
 * entry (an entry is a client's). Converting the lead links the task to the new
 * client; "Edit requests" then saves the rows for them and books the entry.
 */
export const LEAD_REQUESTS_FLAG = "taskLeadRequests";
export const SERVICE_ROW_STATUS_FLAG = "taskServiceRowStatus";

/** The lead a task is for, when it is for no client. */
export const requestLeadId = (t: {
  relatedInvestorId?: string | null; relatedLeadId?: string | null; subjectType?: string | null; subjectId?: string | null;
}): string | null =>
  t.relatedInvestorId || t.subjectType === "investor" ? null : t.relatedLeadId ?? (t.subjectType === "lead" ? t.subjectId ?? null : null);
