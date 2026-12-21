/**
 * Who may merge and un-merge clients (2026-12-21): the permission "Merge and unmerge clients"
 * (`investor.merge`, Customize Access Permissions → Clients & Households). The Owner / Admin
 * always may; a Branch Head has it by default (the rule before it was a tick); anyone else
 * only when it is ticked for them. One function for every merge route and screen: Merge Clients,
 * Find Duplicates, the client page's Unmerge, the Clients list's Merge (folio transfer).
 */
import { can } from "@/lib/auth/rbac";

export const MERGE_CAP = "investor.merge" as const;

export function canMergeClients(session: { roles: string[]; permissions?: string[] | null }): boolean {
  return can(session.roles, MERGE_CAP, session.permissions);
}

export const MERGE_FORBIDDEN = "you do not have permission to merge or unmerge clients";
