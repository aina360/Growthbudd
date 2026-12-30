/** How a report prints a value: a server-safe module, so a server page can print a total as its table does. */
import { formatDate, formatINR } from "@/lib/utils";

export type ReportColumnFormat = "inr" | "number" | "date" | "pct" | "text";

export function formatReportCell(v: unknown, fmt?: ReportColumnFormat): string {
  if (v === null || v === undefined || v === "") return "—";
  if (fmt === "inr") return formatINR(Number(v));
  if (fmt === "date") return formatDate(v as string);
  if (fmt === "number") return Number(v).toLocaleString("en-IN");
  if (fmt === "pct") return `${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
  return String(v);
}
