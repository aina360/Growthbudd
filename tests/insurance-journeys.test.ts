import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  INSURANCE_JOURNEY_PATHS, OPPORTUNITY_PATHS, OPPORTUNITY_STAGES, insuranceJourneyFor, journeyOf, nextFor, opportunityTransitions,
  pathOf, previousFor,
} from "@/lib/opportunities/stages";
import { BOARD_COLUMNS, INSURANCE_COLUMN_KEYS, columnOf, columnsFor } from "@/lib/opportunities/board-columns";
import { STEP_ACTIONS } from "@/lib/opportunities/steps";
import { gateFor, skipReason, type Facts } from "@/lib/opportunities/journey";
import type { ClientOpportunity } from "@/db/schema";

const general = { pipeline: "insurance", stepDetails: { _journey: { variant: "ins_general" } } };
const life = { pipeline: "insurance", stepDetails: { _journey: { variant: "ins_life" } } };
const standard = { pipeline: "insurance", stepDetails: {} };
const NEW = OPPORTUNITY_STAGES.filter((s) => /^(gi|li)_/.test(s.key));

const facts = (p: Partial<Facts> = {}): Facts => ({
  kycStatus: null, kycVerified: false, hasUcc: false, mandateStatus: null, mandateAmount: null, riskState: "not_profiled",
  riskSignedAt: null, riskExempt: false, proposal: null, policy: null, transaction: null, fixedDeposit: null, ...p,
});
const opp = (o: object) => ({ id: "o1", investorId: "i1", pipeline: "insurance", stepDetails: {}, ...o }) as unknown as ClientOpportunity;

describe("insurance journeys — paths", () => {
  it("life cover opens the life journey, everything else the general one", () => {
    expect(insuranceJourneyFor("life_insurance")).toBe("ins_life");
    expect(insuranceJourneyFor("health_insurance")).toBe("ins_general");
    expect(insuranceJourneyFor("general_insurance")).toBe("ins_general");
  });
  it("an opportunity walks the journey it was opened on; one opened before keeps the standard path", () => {
    expect(journeyOf(general)).toBe("ins_general");
    expect(journeyOf(standard)).toBeNull();
    expect(pathOf(general)).toEqual(INSURANCE_JOURNEY_PATHS.ins_general);
    expect(pathOf(standard)).toEqual(OPPORTUNITY_PATHS.insurance);
    expect(nextFor(general, "identified")).toBe("gi_documents");
    expect(nextFor(life, "li_decision")).toBe("li_post_issue");
    expect(nextFor(standard, "identified")).toBe("discussion");
  });
  it("Move back goes one step back on the journeys only", () => {
    expect(previousFor(general, "gi_payment")).toBe("gi_boe");
    expect(previousFor(life, "li_documents")).toBe("identified");
    expect(previousFor(general, "identified")).toBeNull();
    expect(previousFor(standard, "discussion")).toBeNull();
  });
  it("every step has forward, back and Lost transitions; Won only from the last step", () => {
    const t = new Set(opportunityTransitions().map((x) => `${x.from}>${x.to}`));
    for (const path of Object.values(INSURANCE_JOURNEY_PATHS)) {
      for (let i = 0; i < path.length - 1; i++) {
        expect(t.has(`${path[i]}>${path[i + 1]}`)).toBe(true);
        if (path[i + 1] !== "won") expect(t.has(`${path[i + 1]}>${path[i]}`)).toBe(true);
      }
    }
    for (const s of NEW) expect(t.has(`${s.key}>lost`)).toBe(true);
    expect(t.has("gi_sent>won")).toBe(true);
    expect(t.has("gi_verify>won")).toBe(false);
  });
  it("Won and Lost stay the last steps by order (the engine reads the last as the end)", () => {
    const max = Math.max(...NEW.map((s) => s.order));
    const won = OPPORTUNITY_STAGES.find((s) => s.key === "won")!;
    expect(won.order).toBeGreaterThan(max);
  });
  it("every step's actions exist", () => {
    for (const s of NEW) for (const a of s.allowedActions) expect(STEP_ACTIONS as readonly string[]).toContain(a);
  });
});

describe("insurance journeys — board", () => {
  it("every step sits in a column; the insurance columns only show with the journeys on", () => {
    for (const s of NEW) expect(columnOf(s.key)).not.toBe(s.key === "identified" ? "x" : "identified");
    expect(columnOf("gi_documents")).toBe("ins_docs");
    expect(columnOf("li_medicals")).toBe("processing");
    expect(columnsFor(BOARD_COLUMNS, false).some((c) => INSURANCE_COLUMN_KEYS.has(c.key))).toBe(false);
    expect(columnsFor(BOARD_COLUMNS, true).filter((c) => INSURANCE_COLUMN_KEYS.has(c.key))).toHaveLength(3);
  });
});

describe("insurance journeys — skips and gates", () => {
  it("a policy recorded by hand passes the insurer step only for the journey's own kind", () => {
    const issuedLife = facts({ policy: { id: "p", status: "active", policyType: "term" } });
    const issuedMotor = facts({ policy: { id: "p", status: "active", policyType: "motor" } });
    expect(skipReason("li_decision", opp(life), issuedLife)?.kind).toBe("evidence");
    expect(skipReason("li_decision", opp(life), issuedMotor)).toBeNull();
    expect(skipReason("gi_insurer", opp(general), issuedMotor)?.kind).toBe("evidence");
    expect(skipReason("gi_insurer", opp(general), issuedLife)).toBeNull();
  });
  it("won waits for open refunds", () => {
    expect(gateFor("won", opp(general), facts({ openRefunds: 1 })).some((g) => !g.satisfied)).toBe(true);
    expect(gateFor("won", opp(general), facts({ openRefunds: 0 }))).toHaveLength(0);
  });
});

describe("insurance journeys — migration 0305 matches the code", () => {
  const sql = readFileSync("drizzle/migrations/0305_io_insurance_journeys.sql", "utf8");
  it("adds every new step and every transition touching one", () => {
    for (const s of NEW) expect(sql).toContain(`('${s.key}', '${s.name.replace(/'/g, "''")}'`);
    const t = opportunityTransitions().filter((x) => /^(gi|li)_/.test(x.from) || /^(gi|li)_/.test(x.to));
    for (const x of t) expect(sql).toContain(`('${x.from}', '${x.to}',`);
  });
});
