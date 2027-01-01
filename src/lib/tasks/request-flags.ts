/**
 * The firm switches the task forms read, handed over with the page by the dashboard
 * layout (useFirmFlag). Fetched after it, a list opened at once showed the short
 * version, e.g. a row's Status without Link Sent / Link Approved (2027-01-01).
 */
import { ENTRY_ADD_BELOW_FLAG, ENTRY_ON_STATUS_FLAG, ENTRY_ROW_DELETE_FLAG } from "@/lib/business/entry-on-status";
import { PREFERRED_BANK_FLAG } from "@/lib/investors/bank-choice";
import { SIF_SCHEMES_FLAG } from "@/lib/schemes/sif-flag";
import { LEAD_REQUESTS_FLAG, SERVICE_ROW_STATUS_FLAG } from "./lead-requests";
import { TASK_OWNER_FLAG } from "./owner";
import { ROW_STATUS_SYNC_FLAG } from "./row-status-sync";
import { TASK_ALL_WORK_STATUS_FLAG } from "./status-choices";
import { TASK_WORK_STATUS_FLAG } from "./work-status";
import { NO_FINANCIAL_MODE_FLAG, TRANSACTION_MODE_FLAG } from "./request-lines";
import { ROW_STATUSES_FLAG, SIP_START_DATE_FLAG, TASK_PLATFORM_FLAG, TRANSACT_THROUGH_FLAG } from "./request-table-rules";
import {
  EQUITY_TASKS_FLAG, EXTRA_FINANCIAL_FLAG, MORE_SERVICE_TYPES_FLAG, OWN_SERVICE_LIST_FLAG, SIF_REQUESTS_FLAG, TRIMMED_FINANCIAL_FLAG,
} from "./request-types";

export const TASK_FORM_FLAGS = [
  TASK_WORK_STATUS_FLAG, TASK_ALL_WORK_STATUS_FLAG, ROW_STATUS_SYNC_FLAG, ENTRY_ON_STATUS_FLAG, ENTRY_ROW_DELETE_FLAG, ENTRY_ADD_BELOW_FLAG,
  "redemptionOnlineOffline", PREFERRED_BANK_FLAG, SIF_SCHEMES_FLAG, LEAD_REQUESTS_FLAG, SERVICE_ROW_STATUS_FLAG, TASK_OWNER_FLAG,
  NO_FINANCIAL_MODE_FLAG, TRANSACTION_MODE_FLAG, ROW_STATUSES_FLAG, SIP_START_DATE_FLAG, TASK_PLATFORM_FLAG, TRANSACT_THROUGH_FLAG,
  EQUITY_TASKS_FLAG, EXTRA_FINANCIAL_FLAG, MORE_SERVICE_TYPES_FLAG, OWN_SERVICE_LIST_FLAG, SIF_REQUESTS_FLAG, TRIMMED_FINANCIAL_FLAG,
];
