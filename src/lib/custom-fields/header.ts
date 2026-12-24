/**
 * Custom fields ticked "Show in header" (custom_field_defs.show_in_header,
 * migration 0339): their value is drawn in the header of the client's page,
 * beside the PAN. Plain module (no "use client") so a server page can call it.
 */

import { and, asc, eq } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { customFieldDefs } from "@/db/schema";
import { shownFields } from "@/lib/custom-fields/visibility";

export type HeaderField = { label: string; value: string };

const SYMBOLS: Record<string, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£", AED: "AED ", SGD: "S$", JPY: "¥", AUD: "A$", CAD: "C$" };

type Def = { label: string; type: string; options: string[] | null };

/** A stored value as text for the header; "" when there is nothing to show. */
export function headerValueText(def: Def, raw: unknown): string {
  if (raw === null || raw === undefined || raw === "") return "";
  switch (def.type) {
    case "checkbox":
      return raw === true || raw === "true" ? "Yes" : "No";
    case "multiselect":
      return Array.isArray(raw) ? raw.map(String).filter(Boolean).join(", ") : String(raw);
    case "currency": {
      const n = Number(raw);
      if (!Number.isFinite(n)) return String(raw);
      return `${SYMBOLS[def.options?.[0] ?? "INR"] ?? ""}${n.toLocaleString("en-IN")}`;
    }
    case "number": {
      const n = Number(raw);
      return Number.isFinite(n) ? n.toLocaleString("en-IN") : String(raw);
    }
    case "date": {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw));
      return m ? `${m[3]}/${m[2]}/${m[1]}` : String(raw);
    }
    default:
      return String(raw).trim();
  }
}

/**
 * The client's header fields, in the firm's field order: those ticked "Show in
 * header" that hold a value for this client and are not hidden by "Show only when".
 */
export async function loadClientHeaderFields(
  tx: Tx,
  tenantId: string,
  customFields: Record<string, unknown> | null | undefined
): Promise<HeaderField[]> {
  if (!customFields) return [];
  const defs = await tx
    .select({
      key: customFieldDefs.key,
      label: customFieldDefs.label,
      type: customFieldDefs.type,
      options: customFieldDefs.options,
      showInHeader: customFieldDefs.showInHeader,
      showWhen: customFieldDefs.showWhen,
    })
    .from(customFieldDefs)
    .where(
      and(
        eq(customFieldDefs.tenantId, tenantId),
        eq(customFieldDefs.entity, "investor")
      )
    )
    .orderBy(asc(customFieldDefs.sortOrder), asc(customFieldDefs.createdAt));
  const out: HeaderField[] = [];
  for (const d of shownFields(defs, customFields)) {
    if (!d.showInHeader) continue;
    const value = headerValueText(d, customFields[d.key]);
    if (value) out.push({ label: d.label, value });
  }
  return out;
}
