/** Export — Insurance commission (/dashboard/insurance/commission): the entries under the screen's own filters (lib/insurance/commission/list.ts). */
import { sql, type SQL } from "drizzle-orm";
import { can } from "@/lib/auth/rbac";
import { LINE_LABEL, lineSql, POLICY_TYPE_LABEL } from "@/lib/insurance/book";
import { FOR_LABEL, KIND_LABEL, STATUS_LABEL } from "@/lib/insurance/commission/core";
import { COMMISSION_ORDER, commissionWhere, INSURER, POLICY_NO } from "@/lib/insurance/commission/list";
import { COMMISSION_FROM } from "@/lib/insurance/commission/service";
import type { ExportColumn, ExportModule } from "../types";

const word = (value: SQL, labels: Record<string, string>): SQL =>
  sql`CASE ${value} ${sql.join(Object.entries(labels).map(([k, v]) => sql`WHEN ${k} THEN ${v}::text`), sql` `)} ELSE ${value} END`;
const col = (group: string, key: string, label: string, value: SQL, extra: Partial<ExportColumn> = {}): ExportColumn => ({ key, label, group, sql: value, default: true, ...extra });

export const insuranceCommissionsExport: ExportModule = {
  key: "insurance-commissions",
  label: "Insurance commission",
  fileName: "insurance-commission",
  recordId: sql`c.id`,
  piiSubject: "investor",
  canView: (s) => can(s.roles, "insurance.commission.view", s.permissions),
  from: COMMISSION_FROM,
  where: async (tx, session, params) => [await commissionWhere(tx, session, Object.fromEntries(params))],
  orderBy: COMMISSION_ORDER,
  columns: [
    col("Commission", "kind", "Type", word(sql`c.kind`, KIND_LABEL)),
    col("Policy", "holder", "Client", sql`i.name`),
    col("Policy", "policyNumber", "Policy number", POLICY_NO),
    col("Policy", "insurer", "Insurer", INSURER),
    col("Policy", "product", "Product", word(sql`p.policy_type`, POLICY_TYPE_LABEL)),
    col("Policy", "line", "Line", sql`CASE WHEN p.id IS NOT NULL THEN ${word(lineSql("p"), LINE_LABEL)} END`),
    col("Commission", "party", "From / to", sql`c.party`),
    col("Commission", "basePremium", "Premium", sql`c.base_premium`, { kind: "money" }),
    col("Commission", "rate", "Rate %", sql`c.rate::float8`, { kind: "number" }),
    col("Commission", "amount", "Amount", sql`c.amount`, { kind: "money" }),
    col("Commission", "receivedAmount", "Received / paid", sql`c.received_amount`, { kind: "money" }),
    col("Commission", "difference", "Difference", sql`c.received_amount - c.amount`, { kind: "money" }),
    col("Commission", "gst", "GST", sql`c.gst_amount`, { kind: "money" }),
    col("Commission", "tds", "TDS", sql`c.tds_amount`, { kind: "money" }),
    col("Commission", "status", "Status", word(sql`c.status`, STATUS_LABEL)),
    col("Commission", "dueOn", "Due by", sql`c.due_on`, { kind: "date" }),
    col("Commission", "settledOn", "Received / paid on", sql`c.settled_on`, { kind: "date" }),
    col("Commission", "reference", "Reference", sql`c.reference`),
    col("Commission", "statementRef", "Statement", sql`c.statement_ref`),
    col("Commission", "commissionFor", "Commission for", sql`CASE WHEN c.is_clawback THEN 'Clawback' ELSE ${word(sql`c.commission_for`, FOR_LABEL)} END`),
    col("Commission", "periodLabel", "Period", sql`c.period_label`),
    col("Commission", "remarks", "Remarks", sql`c.remarks`),
    col("Record", "entryDate", "Entered on", sql`c.entry_date`, { kind: "date" }),
    col("Record", "madeBy", "Entered by", sql`(SELECT mu.name FROM users mu WHERE mu.id = c.created_by)`, { default: false }),
  ],
};
