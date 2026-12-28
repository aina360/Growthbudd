/**
 * Agency Master — the rules, the sample sheet and the settings entry. Nothing
 * here needs a database (tests/agencies-db.test.ts does).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { AGENCY_SEGMENTS, AgencyBody, duplicateReason } from "@/lib/agencies/entry";
import { agencyConditions } from "@/lib/agencies/list-filter";
import { matchHeaders, sheetHeader } from "@/lib/imports/sheet/spec";
import { agenciesSpec } from "@/lib/imports/sheet/specs/agencies";

const render = (params: string) =>
  new PgDialect().sqlToQuery(sql.join(agencyConditions("t", new URLSearchParams(params)), sql` AND `));

describe("an agency", () => {
  it("needs only a name, and keeps blanks as nothing", () => {
    const a = AgencyBody.parse({ agencyName: "  Shah Agency ", agencyCode: " ", segment: "", email: "" });
    expect(a).toMatchObject({ agencyName: "Shah Agency", agencyCode: null, segment: null, email: null, contactNo: null, isActive: true });
  });

  it("refuses a missing name, a bad email and a bad number", () => {
    expect(AgencyBody.safeParse({ agencyName: " " }).success).toBe(false);
    expect(AgencyBody.safeParse({ agencyName: "A", email: "nope" }).success).toBe(false);
    expect(AgencyBody.safeParse({ agencyName: "A", contactNo: "call me" }).success).toBe(false);
  });

  it("can be a Fixed Deposits company", () => {
    expect(AgencyBody.parse({ agencyName: "A", segment: "fixed_deposits" }).segment).toBe("fixed_deposits");
    expect(AGENCY_SEGMENTS.map((s) => s.label)).toEqual(["Life Insurance", "GIC", "Fixed Deposits", "Life Insurance & GIC"]);
  });

  it("has one code per insurance company", () => {
    const have = [{ agencyName: "Shah Agency", agencyCode: "A1", insurer: "LIC" }];
    expect(duplicateReason({ agencyName: "Other", agencyCode: "a1", insurer: "lic" }, have)).toContain("A1".toLowerCase());
    expect(duplicateReason({ agencyName: "Shah Agency", agencyCode: "A1", insurer: "Star" }, have)).toBeNull();
    expect(duplicateReason({ agencyName: "Shah Agency", agencyCode: "A2", insurer: "LIC" }, have)).toBeNull();
  });
});

describe("the sample sheet", () => {
  it("has headings the importer reads, and example rows that pass the form's rules", () => {
    const match = matchHeaders(agenciesSpec.columns.map(sheetHeader), agenciesSpec);
    expect(match.missing).toEqual([]);
    expect(match.ignored).toEqual([]);
    for (const e of agenciesSpec.examples) {
      const parsed = AgencyBody.safeParse({
        agencyName: e.agencyName, agencyCode: e.agencyCode, insurer: e.insurer,
        segment: AGENCY_SEGMENTS.find((s) => s.label === e.segment)?.value,
        contactNo: e.contactNo, email: e.email ?? "",
      });
      expect(parsed.success).toBe(true);
    }
  });
});

describe("the list's conditions", () => {
  it("binds what is typed, and takes % literally", () => {
    const q = render("q=50%25&segment=life,both&status=active");
    expect(q.sql).toContain("insurance_agencies.is_active");
    expect(q.params).toContain("%50\\%%");
    expect(q.params).toEqual(expect.arrayContaining(["life", "both"]));
  });
});

describe("Settings", () => {
  it("shows Agency master straight after Scheme master", () => {
    const file = readFileSync("src/components/settings/SettingsDirectory.tsx", "utf8");
    expect(file).toMatch(/title: "Scheme master"[^\n]*\n\s*\{ icon: Briefcase, title: "Agency master"/);
  });
});

describe("the Advanced filter", () => {
  it("knows the agency fields", () => {
    const af = JSON.stringify({ type: "group", op: "AND", children: [{ type: "predicate", field: { kind: "attr", path: "agency_code" }, op: "contains", value: "g" }] });
    const q = render(new URLSearchParams({ af }).toString());
    expect(q.sql).toContain("insurance_agencies");
    expect(q.sql).toContain("agency_code");
  });
});

describe("the page", () => {
  // A server page calling a function from a "use client" file fails only when it
  // is opened: tsc, lint and every other check pass.
  it("takes the button's look from the server-safe file", () => {
    const file = readFileSync("src/app/dashboard/agencies/page.tsx", "utf8");
    expect(file).not.toMatch(/buttonClass[^\n]*"@\/components\/ui\/Button"/);
  });
});
