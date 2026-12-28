/** The Agency Master import sheet — see ../spec.ts. Pure data. */
import { AGENCY_LABELS, AGENCY_SEGMENTS, AGENCY_STATUSES } from "@/lib/agencies/entry";
import type { SheetSpec } from "../spec";
import { MAX_IMPORT_ROWS } from "../spec";

export const agenciesSpec: SheetSpec = {
  entity: "agencies",
  label: "Agencies",
  singular: "agency",
  maxRows: MAX_IMPORT_ROWS,
  columns: [
    { key: "agencyName", header: AGENCY_LABELS.agencyName, required: true, kind: "text", aliases: ["Agency", "Agent Name", "Name"], help: "The agency's name (150 characters at most)." },
    { key: "agencyCode", header: AGENCY_LABELS.agencyCode, kind: "text", aliases: ["Agent Code", "Code"], help: "The code the insurance company gave the agency." },
    { key: "insurer", header: AGENCY_LABELS.insurer, kind: "text", aliases: ["Insurer", "Company", "Insurance Co"], help: "The company the code is with." },
    { key: "segment", header: AGENCY_LABELS.segment, kind: "enum", options: AGENCY_SEGMENTS, aliases: ["Business", "Type", "Segment"], help: "Life Insurance, GIC, Fixed Deposits, or Life Insurance & GIC." },
    { key: "contactNo", header: AGENCY_LABELS.contactNo, kind: "text", aliases: ["Contact Number", "Mobile", "Mobile No", "Phone"], help: "6 to 20 digits; spaces, + - and brackets are fine." },
    { key: "email", header: AGENCY_LABELS.email, kind: "text", aliases: ["Email", "Email Address"], help: "The agency's email address." },
    { key: "status", header: AGENCY_LABELS.status, kind: "enum", options: AGENCY_STATUSES, help: "Blank means Active. An inactive agency is not offered on a new policy." },
    { key: "remarks", header: AGENCY_LABELS.remarks, kind: "longtext", aliases: ["Notes"], help: "Anything else." },
  ],
  // The names are refused on import, so an example row can never become an agency.
  examples: [
    {
      agencyName: "Sample Agency 1", agencyCode: "AGN001", insurer: "Sample Life Insurance Co", segment: "Life Insurance",
      contactNo: "98765 43210", email: "agency1@example.com", status: "Active", remarks: "Delete this example row",
    },
    {
      agencyName: "Sample Agency 2", agencyCode: "AGN002", insurer: "Sample General Insurance Co", segment: "GIC",
      contactNo: "91234 56780", remarks: "Delete this example row",
    },
  ],
  notes: [
    "Only Agency Name is required.",
    "An agency already in the master (same code with the same company) is not added again.",
    "Replace the example rows (Sample Agency 1 and 2) with your own — they are never imported.",
  ],
};
