/**
 * Settings → Company master: the companies whose products a firm places, in
 * three sections. The insurer on the Agency Master and on the policy, claim and
 * commission forms is picked from it. Stored in master_values (one master type
 * per section); a record keeps the company's NAME, so a name here is what gets
 * written there.
 *
 * Not the Company Master MODULE (lib/company-master), one firm's register of
 * outside companies and the people at them.
 *
 * Plain module: the page, the forms, the APIs and the seeds read it.
 */
import { z } from "zod";

export const COMPANY_SECTIONS = [
  { value: "life", label: "Life Insurance", masterType: "company_life" },
  { value: "general", label: "General Insurance", masterType: "company_general" },
  { value: "fixed_deposits", label: "Fixed Deposits", masterType: "company_fixed_deposit" },
] as const;

export type CompanySection = (typeof COMPANY_SECTIONS)[number]["value"];

export const sectionLabel = (v: CompanySection) => COMPANY_SECTIONS.find((s) => s.value === v)!.label;
export const sectionOfType = (masterType: string): CompanySection | null =>
  COMPANY_SECTIONS.find((s) => s.masterType === masterType)?.value ?? null;

/** Which sections an agency of this Type of Company picks its company from. */
export function sectionsForType(segment: string | null | undefined): CompanySection[] {
  if (segment === "both") return ["life", "general"];
  const s = COMPANY_SECTIONS.find((x) => x.value === segment);
  return s ? [s.value] : [];
}

export type Company = { id: string; name: string; section: CompanySection };

/** Words that differ between a document and the list without meaning another company. */
const FILLER = new Set(["insurance", "insurers", "co", "company", "ltd", "limited", "general", "the", "allied", "and", "pvt", "private"]);
const core = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w && !FILLER.has(w)).join(" ");

/**
 * The listed company a name read off a policy document means ("HDFC ERGO General
 * Insurance Company Limited" → "HDFC Ergo General Insurance Co Ltd"), or null
 * unless exactly one fits.
 */
export function matchCompany(name: string, companies: Company[], section: CompanySection): string | null {
  const want = core(name);
  if (!want) return null;
  const fits = [...new Set(companies.filter((c) => c.section === section && core(c.name) === want).map((c) => c.name))];
  return fits.length === 1 ? fits[0] : null;
}

export const CompanyBody = z.object({
  name: z
    .string()
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1, "Company name is required").max(150, "At most 150 characters")),
  section: z.enum(["life", "general", "fixed_deposits"], { message: "Choose the section" }),
});

/** The General Insurance companies every firm starts with: the list supplied
 *  on 2026-12-28. Migration 0426 adds the same names to firms already here. */
export const GENERAL_COMPANIES = [
  "Agricultural Insurance Co Ltd",
  "Acko General Insurance Limited",
  "Bajaj Allianz General Insurance Co Ltd",
  "Bharti AXA General Insurance Co Ltd",
  "Cholamandalam MS General Insurance",
  "Edelweiss General Insurance Co Ltd",
  "Generali India Insurance Co Ltd",
  "Go Digit General Insurance Limited",
  "HDFC Ergo General Insurance Co Ltd",
  "ICICI Lombard General Insurance Co Ltd",
  "Indusind General Insurance Co Ltd",
  "IFFCO-Tokio General Insurance Co Ltd",
  "Zurich Kotak General Insurance Co Ltd",
  "Kshema General Insurance Co Ltd",
  "Kiwi General Insurance Co Ltd",
  "Liberty General Insurance Ltd",
  "Magma HDI General Insurance Co Ltd",
  "National Insurance Co Ltd",
  "Navi General Insurance Ltd",
  "Protec General Insurance Co Ltd",
  "Raheja QBE General Insurance Co Ltd",
  "Royal Sundaram General Insurance Co Ltd",
  "SBI General Insurance Co Ltd",
  "Shriram General Insurance Co Ltd",
  "Tata AIG General Insurance Co Ltd",
  "The New India Assurance Co Ltd",
  "United India Assurance Co Ltd",
  "Universal Sompo General Insurance Co Ltd",
  "Zuno General Insurance Co Ltd",
  "Aditya Birla Health Insurance Co Ltd",
  "Care Health Insurance Ltd",
  "ManipalCigna TTK Health Insurance Co Ltd",
  "Niva Bupa Health Insurance Co Ltd",
  "Star Health & Allied Insurance Co Ltd",
  "Prudential Health Insurance Co Ltd",
  "Galaxy Health Insurance Co Ltd",
  "Narayana Health Insurance Co Ltd",
];
