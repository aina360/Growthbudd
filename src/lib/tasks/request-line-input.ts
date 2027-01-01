/**
 * One row of a task's request table as the API takes it — the same for a new
 * task (POST /api/tasks) and for editing a saved one (PATCH /api/tasks/[id]).
 */

import { z } from "zod";
import { POLICY_TYPES } from "@/db/schema";
import { PREFERRED_BANK_MAX } from "@/lib/investors/bank-choice";
import { PLATFORM_MAX, STORED_TXN_STATUS_KEYS, TXN_STATUS_KEYS } from "@/lib/tasks/request-table-rules";

export const MAX_REQUEST_LINES = 50;

export const RequestLineInput = z.object({
  /** "" = the task is for a lead (lib/tasks/lead-requests). */
  investorId: z.union([z.string().uuid(), z.literal("")]),
  investorName: z.string().max(200),
  requestKey: z.string().max(60),
  insuranceType: z.enum(POLICY_TYPES).optional(),
  schemeName: z.string().max(250).optional(),
  schemeCode: z.string().max(40).optional(),
  amcName: z.string().max(150).optional(),
  assetCategory: z.string().max(150).optional(),
  fromSchemeName: z.string().max(250).optional(),
  fromSchemeCode: z.string().max(40).optional(),
  amount: z.number().min(0).max(1e13).optional(),
  units: z.number().min(0).optional(),
  allUnits: z.boolean().optional(),
  folio: z.string().max(60).optional(),
  sipDay: z.string().regex(/^([1-9]|[12]\d|2[0-8])$/).optional(),
  frequency: z.enum(["daily", "weekly", "monthly", "quarterly", "half_yearly", "yearly"]).optional(),
  mode: z.enum(["online", "offline", "physical", "nse", "cams"]).optional(),
  /** How the client pays for a Financial row that takes money in. */
  paymentMode: z.enum(["mandate", "upi", "cheque", "rtgs_neft", "netbanking"]).optional(),
  note: z.string().max(300).optional(),
  /** Bank / address change: what is on record and what it becomes. */
  oldDetails: z.string().max(500).optional(),
  newDetails: z.string().max(500).optional(),
  /** A SIP registration's start date (flag sipStartDate). */
  startDate: z.string().date().optional(),
  preferredBank: z.string().trim().max(PREFERRED_BANK_MAX).optional(),
  /** The platform a Financial row goes through (flag taskPlatform). */
  platform: z.string().trim().max(PLATFORM_MAX).optional(),
  /** How a Financial row's transaction went; absent = Pending. */
  txnStatus: z.enum(STORED_TXN_STATUS_KEYS).optional(),
  /** Already in Business Entries, as the task holds it (lib/business/entry-on-status). */
  booked: z.boolean().optional(),
});
export type RequestLineInput = z.infer<typeof RequestLineInput>;

/** Every row the task should have after the save, and what the editor opened on (requestMark). */
export const RequestEdit = z.object({
  lines: z.array(RequestLineInput).min(1).max(MAX_REQUEST_LINES),
  mark: z.string().max(60),
});

/** One row's transaction status, marked on the task page. `mark` is that row's
 *  (rowMark), so a row changed or moved meanwhile is not marked by mistake. */
export const RowStatus = z.object({
  row: z.number().int().min(0).max(MAX_REQUEST_LINES - 1),
  status: z.enum(TXN_STATUS_KEYS),
  mark: z.string().max(60),
});
