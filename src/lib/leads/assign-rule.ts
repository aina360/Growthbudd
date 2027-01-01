/**
 * Editing and handing over a lead from its own page (firm flag `leadAssign`;
 * We Care Freedom Wealth, 2027-01-01). Pure; safe for server and client.
 *
 * Without the flag only someone who may edit every lead can give one to another
 * person. With it, whoever may edit the lead (an RM: their own) may too, to any
 * active team member. The lead then leaves an own-leads-only RM's list.
 */
export const LEAD_ASSIGN_FLAG = "leadAssign";

export function mayChangeLeadOwner(v: { editsAll: boolean; editsOwn: boolean; flag: boolean }): boolean {
  return v.editsAll || (v.flag && v.editsOwn);
}
