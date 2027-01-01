/**
 * The mobile app's settings feed (GET /api/mobile/config) — everything the
 * app needs to look and behave like THIS firm's CRM for THIS person, read
 * live, so a change made in the CRM reaches the app without an app release
 * (the firm's rule of 2026-12-16):
 *
 *   flags         every feature flag the firm has (package + its overrides)
 *   navBlocked    sidebar modules this person cannot open — the CRM layout's
 *                 gates: platform Module Controls, the firm's nav grant, the
 *                 person's own module grant (an owner gets the firm's set),
 *                 the money and insurance permissions (lib/auth/money-access),
 *                 and, for a role limited to its own menu, all the rest
 *   hiddenSections the sections the firm took off its client and lead pages
 *                 (Customize page → save for the firm); keys as on the web page
 *   amounts       may this person see clients' investment amounts
 *   blueprint     may this person see the lead / client journey (blueprintVisible,
 *                 lib/blueprints/visibility: a role limited to its own menu keeps it)
 *   allowedFields the firm's field allow-list (null = every field)
 *   masters       the firm's own dropdown lists (Settings → Masters); a type
 *                 the firm has no active values for is left out, and the app
 *                 keeps its built-in list (the CRM's useMasterLabels rule)
 *   customFields  the firm's custom fields for clients and leads
 *   requestTypes  the task request types this firm offers, per category,
 *                 after its moreServiceTypes / ownServiceList switches
 *
 * Who sees which records is NOT here — the APIs apply it on every request.
 */
import { createHash } from "crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { customFieldDefs, masterValues, tenantUiLayouts, users } from "@/db/schema";
import type { SessionUser } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { insurancePageRefused, isMoneyPath, seesAmounts } from "@/lib/auth/money-access";
import { loadModuleControls } from "@/lib/platform/module-controls";
import { ALL_NAV_ITEMS, gatedNavKeyForPath, isGatableNav, tenantAccessibleNavKeys } from "@/config/nav-access";
import { BLUEPRINT_NAV_KEY } from "@/lib/blueprints/visibility";
import { INSURANCE_DESK_FLAG } from "@/lib/auth/insurance-desk";
import { loadFirmMenu } from "@/lib/nav/firm-menu";
import { onlyTheirModules, shortMenuFor, withInsuranceDesk } from "@/lib/nav/short-menu";
import {
  EQUITY_TASKS_FLAG, EXTRA_FINANCIAL_FLAG, TRIMMED_FINANCIAL_FLAG, MORE_SERVICE_TYPES_FLAG, OWN_SERVICE_LIST_FLAG, SIF_REQUESTS_FLAG, requestTypesFor, withSifRequests, type RequestType,
} from "@/lib/tasks/request-types";
import { loadRelationshipTypes } from "@/lib/families/master";

/** The master lists the app's forms draw from. */
export const APP_MASTER_TYPES = [
  "lead_source", "interest_product", "service_request_type", "task_priority", "client_category",
  "goal_type", "occupation", "income_range", "meeting_type", "relationship",
  "business_product_type", "business_platform", "business_associate",
] as const;

export type MobileConfig = {
  version: string;
  flags: Record<string, unknown>;
  navBlocked: string[];
  hiddenSections: { client: string[]; lead: string[] };
  amounts: boolean;
  blueprint: boolean;
  allowedFields: string[] | null;
  masters: Record<string, Array<{ key: string; label: string }>>;
  customFields: Record<"investor" | "lead", Array<{
    key: string; label: string; type: string; options: string[] | null; required: boolean;
    section: string | null; showInHeader: boolean; sortOrder: number;
    /** Shown only while another field holds one of these answers (lib/custom-fields/visibility); null = always. */
    showWhen: { field: string; in: string[] } | null;
  }>>;
  requestTypes: Record<"financial" | "non_financial" | "insurance", RequestType[]> & { equity?: RequestType[] };
};

export async function loadMobileConfig(tx: Tx, session: SessionUser): Promise<MobileConfig> {
  const license = await loadTenantLicense(session.tenantId, session.roles);
  const flags = (license.featureFlags ?? {}) as Record<string, unknown>;

  // Sidebar gates (the dashboard layout's canSee, minus role / capability
  // gates, which the app applies from /api/me capabilities).
  const [controls, [me]] = await Promise.all([
    loadModuleControls(),
    tx.select({ enabledModules: users.enabledModules }).from(users).where(eq(users.id, session.userId)).limit(1),
  ]);
  const firmSet = new Set(tenantAccessibleNavKeys({
    allowedNav: license.allowedNav, enabledModules: license.enabledModules, enabledFeatures: license.enabledFeatures,
  }));
  const isOwner = session.roles.includes("owner");
  const userModules = me?.enabledModules ?? null;
  const amounts = seesAmounts(session);
  // A role the firm limits to its own menu ("only these modules") opens nothing else.
  const menu = withInsuranceDesk(isOwner ? null : await loadFirmMenu(tx, session.tenantId), flags[INSURANCE_DESK_FLAG] === true);
  const menuHrefs = onlyTheirModules(session.roles, menu) ? shortMenuFor(session.roles, menu) : null;
  const onlyKeys = menuHrefs && new Set([...menuHrefs].flatMap((h) => [h, gatedNavKeyForPath(h) ?? h]));
  /** The platform switch, the firm's grant and the person's own (navEnabledForUser's three gates). */
  const granted = (key: string) =>
    controls[key] !== "disabled" && (!isGatableNav(key) || (firmSet.has(key) && (isOwner || userModules === null || userModules.includes(key))));
  const navBlocked = ALL_NAV_ITEMS.map((i) => i.key).filter((key) => {
    if (!granted(key)) return true;
    // The middleware refuses these pages and their routes; the app must not offer them.
    if ((!amounts && isMoneyPath(key)) || insurancePageRefused(key, session)) return true;
    return isGatableNav(key) && !!onlyKeys && !onlyKeys.has(key);
  });

  const layoutRows = await tx
    .select({ moduleKey: tenantUiLayouts.moduleKey, data: tenantUiLayouts.data })
    .from(tenantUiLayouts)
    .where(and(eq(tenantUiLayouts.tenantId, session.tenantId), eq(tenantUiLayouts.kind, "related_lists")));
  const hiddenOf = (moduleKey: string): string[] => {
    const hidden = (layoutRows.find((r) => r.moduleKey === moduleKey)?.data as { hidden?: unknown } | null | undefined)?.hidden;
    return Array.isArray(hidden) ? hidden.filter((k): k is string => typeof k === "string") : [];
  };
  const hiddenSections = { client: hiddenOf("investors-detail"), lead: hiddenOf("leads-detail") };

  const masterRows = await tx
    .select({ type: masterValues.masterType, key: masterValues.key, label: masterValues.label })
    .from(masterValues)
    .where(and(
      eq(masterValues.tenantId, session.tenantId),
      inArray(masterValues.masterType, [...APP_MASTER_TYPES]),
      eq(masterValues.isActive, true),
    ))
    .orderBy(asc(masterValues.sortOrder), asc(masterValues.label));
  const masters: MobileConfig["masters"] = {};
  for (const r of masterRows) {
    // A blank label is kept: a client category with no name reads "Category X".
    (masters[r.type] ??= []).push({ key: r.key, label: r.label ?? "" });
  }
  // Family relationships are the list the Families module reads, not a master table.
  masters.relationship = (await loadRelationshipTypes(tx, session.tenantId)).map(({ key, label }) => ({ key, label }));

  const defs = await tx
    .select()
    .from(customFieldDefs)
    .where(eq(customFieldDefs.tenantId, session.tenantId))
    .orderBy(asc(customFieldDefs.sortOrder), asc(customFieldDefs.label));
  const customFields: MobileConfig["customFields"] = { investor: [], lead: [] };
  for (const d of defs) {
    customFields[d.entity].push({
      key: d.key, label: d.label, type: d.type, options: d.options ?? null, required: d.required,
      section: d.section ?? null, showInHeader: d.showInHeader, sortOrder: d.sortOrder,
      showWhen: d.showWhen ?? null,
    });
  }

  const more = flags[MORE_SERVICE_TYPES_FLAG] === true;
  const own = flags[OWN_SERVICE_LIST_FLAG] === true;
  const extraMoney = flags[EXTRA_FINANCIAL_FLAG] === true;
  const requestTypes: MobileConfig["requestTypes"] = {
    financial: withSifRequests(requestTypesFor("financial", more, own, extraMoney, flags[TRIMMED_FINANCIAL_FLAG] === true), "financial", flags[SIF_REQUESTS_FLAG] === true),
    non_financial: requestTypesFor("non_financial", more, own),
    insurance: requestTypesFor("insurance", more, own),
    ...(flags[EQUITY_TASKS_FLAG] === true ? { equity: requestTypesFor("equity") } : {}),
  };

  const body = { flags, navBlocked, hiddenSections, amounts, blueprint: granted(BLUEPRINT_NAV_KEY), allowedFields: license.allowedFields ?? null, masters, customFields, requestTypes };
  const version = createHash("sha1").update(JSON.stringify(body)).digest("hex").slice(0, 16);
  return { version, ...body };
}
