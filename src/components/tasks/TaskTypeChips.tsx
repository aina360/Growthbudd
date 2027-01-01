"use client";

/**
 * "What kind of task?" on the New task form — General · Financial ·
 * Non-financial · Insurance, and Equity Team where the firm has it. Every type but General then lists its requests in
 * RequestTable.
 */

import type { TaskCategory } from "@/lib/tasks/request-types";

const CATEGORIES: Array<[TaskCategory, string]> = [
  ["general", "General"],
  ["financial", "Financial"],
  ["non_financial", "Non-financial"],
  ["insurance", "Insurance"],
  ["equity", "Equity Team"],
];

export function TaskTypeChips({
  category,
  onCategory,
  generalOnly = false,
  equity = false,
}: {
  category: TaskCategory;
  onCategory: (c: TaskCategory) => void;
  /** A task for a lead is a general task unless the firm has `taskLeadRequests`: the request types are for a client's account. */
  generalOnly?: boolean;
  /** The firm's `equityTasks` flag: also offer Equity Team. */
  equity?: boolean;
}) {
  return (
    <div>
      <div className="mb-1 text-xs font-medium">Type of task</div>
      <div className="inline-flex max-w-full flex-wrap gap-0.5 rounded-lg border border-border bg-card p-0.5" role="radiogroup" aria-label="Type of task">
        {CATEGORIES.filter(([key]) => key !== "equity" || equity || category === "equity").map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={category === key}
            disabled={generalOnly && key !== "general"}
            title={generalOnly && key !== "general" ? "These tasks are for a client — switch “This task is for” to Client" : undefined}
            onClick={() => onCategory(key)}
            className={`rounded-md px-3 py-1 text-xs font-medium transition ${
              category === key ? "bg-primary text-primary-foreground" : "hover:bg-secondary"
            } ${generalOnly && key !== "general" ? "cursor-not-allowed opacity-40 hover:bg-transparent" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
