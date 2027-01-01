/**
 * We Care's lead journey (flag wcfwLeadFlow): the order, the lead / client
 * boundary, the automatic moves and that every button is a move the engine
 * allows.
 */
import { describe, expect, it } from "vitest";
import { LEAD_TO_CLIENT_STAGES, LEAD_TO_CLIENT_TRANSITIONS } from "@/lib/blueprints/lead_to_client";
import { STAGE_ACTIONS } from "@/lib/blueprints/stage-actions";
import {
  WCFW_EXTRA_TRANSITIONS,
  WCFW_ORDER,
  WCFW_PIPELINE,
  WCFW_STAGE_ACTIONS,
  stageActionsFor,
  wcfwAllowsMove,
  wcfwColumn,
  wcfwEventTarget,
  wcfwIsAhead,
  wcfwPhase,
  wcfwStageDisplay,
} from "@/lib/blueprints/wcfw-flow";

const STAGE_KEYS = new Set(LEAD_TO_CLIENT_STAGES.map((s) => s.key));
const allowed = (from: string, to: string) =>
  LEAD_TO_CLIENT_TRANSITIONS.some((t) => t.from === from && t.to === to) || !!wcfwAllowsMove(from, to);

describe("We Care's lead journey", () => {
  it("orders only real stages, each once", () => {
    for (const k of WCFW_ORDER) expect(STAGE_KEYS.has(k), k).toBe(true);
    expect(new Set(WCFW_ORDER).size).toBe(WCFW_ORDER.length);
    // Risk Profile Done (2026-12-18) is not a step of We Care's journey: there
    // the risk profile and the proposal are one step (migration 0388 skips it).
    const notUsed = new Set(["risk_profiled"]);
    for (const k of STAGE_KEYS) if (!notUsed.has(k)) expect(WCFW_ORDER.includes(k), k).toBe(true);
    expect(WCFW_ORDER).not.toContain("risk_profiled");
  });

  it("keeps everything up to Won Lead on the lead", () => {
    for (const k of ["new", "meeting_done", "proposal_sent", "documents_received", "online_kyc", "ucc_activated", "mandate_activated", "transaction_successful", "won_lead", "not_qualified"]) {
      expect(wcfwPhase(k), k).toBe("lead");
    }
    for (const k of ["family_mapping", "update_information", "add_in_review_sheet", "insurance_quote"]) {
      expect(wcfwPhase(k), k).toBe("client");
    }
  });

  it("moves forward along Zoho's order", () => {
    expect(wcfwIsAhead("proposal_sent", "request_documents")).toBe(true);
    expect(wcfwIsAhead("kyc_validated", "meeting_done")).toBe(false);
    expect(wcfwIsAhead("transaction_successful", "won_lead")).toBe(true);
    expect(wcfwIsAhead("not_qualified", "call_done")).toBe(true);
  });

  it("opens documents on an approved proposal, and Family Mapping on conversion", () => {
    expect(wcfwEventTarget("proposal.accepted", "mf")).toBe("request_documents");
    expect(wcfwEventTarget("proposal.accepted", null)).toBe("request_documents");
    expect(wcfwEventTarget("proposal.accepted", "insurance")).toBe("won_lead");
    expect(wcfwEventTarget("client.converted", "mf")).toBe("family_mapping");
    expect(wcfwEventTarget("meeting.completed", "mf")).toBeUndefined();
  });

  it("offers only moves the engine allows", () => {
    for (const [from, actions] of Object.entries(WCFW_STAGE_ACTIONS)) {
      for (const a of actions) {
        if (a.targetStage === from) continue;
        expect(STAGE_KEYS.has(a.targetStage), `${from} → ${a.targetStage}`).toBe(true);
        expect(allowed(from, a.targetStage), `${from} → ${a.targetStage} (${a.label})`).toBe(true);
      }
    }
    for (const t of WCFW_EXTRA_TRANSITIONS) {
      expect(STAGE_KEYS.has(t.from) && STAGE_KEYS.has(t.to), `${t.from} → ${t.to}`).toBe(true);
    }
  });

  it("never wins a lead straight from the meeting or the proposal", () => {
    for (const k of ["meeting_done", "proposal_sent"]) {
      expect(WCFW_STAGE_ACTIONS[k].some((a) => a.targetStage === "won_lead"), k).toBe(false);
    }
    // The standard journey still does.
    expect(STAGE_ACTIONS.meeting_done.some((a) => a.targetStage === "won_lead")).toBe(true);
  });

  it("asks why on every rejection", () => {
    const rejections = Object.values(WCFW_STAGE_ACTIONS).flat().filter((a) => /rejected|failed/i.test(a.label));
    expect(rejections.length).toBeGreaterThanOrEqual(4);
    for (const a of rejections) expect(a.requireReason, a.label).toBe(true);
  });

  it("keeps the standard buttons for other firms and for steps it does not change", () => {
    expect(stageActionsFor("standard", "meeting_done")).toBe(STAGE_ACTIONS.meeting_done);
    expect(stageActionsFor(undefined, "kyc_pending")).toBe(STAGE_ACTIONS.kyc_pending);
    expect(stageActionsFor("wcfw", "new")).toBe(STAGE_ACTIONS.new);
    expect(stageActionsFor("wcfw", "kyc_pending")).toBe(WCFW_STAGE_ACTIONS.kyc_pending);
  });

  it("puts every stored step in exactly one board column", () => {
    const seen = new Map<string, string>();
    for (const c of WCFW_PIPELINE) {
      for (const m of c.members) {
        expect(seen.has(m), `${m} in ${seen.get(m)} and ${c.key}`).toBe(false);
        seen.set(m, c.key);
      }
    }
    for (const k of WCFW_ORDER.filter((x) => wcfwPhase(x) === "lead")) expect(wcfwColumn(k), k).not.toBeNull();
    expect(wcfwColumn("")?.key).toBe("new");
    expect(wcfwStageDisplay("online_kyc")).toBe("KYC · Video KYC in Process");
    expect(wcfwStageDisplay("meeting_done")).toBe("Meeting Done");
  });
});

describe("We Care's Clients board", () => {
  it("holds only the steps after conversion", async () => {
    const { wcfwClientBoardColumn, WCFW_FROM_BEFORE } = await import("@/lib/blueprints/wcfw-flow");
    expect(wcfwClientBoardColumn("family_mapping")).toBe("family_mapping");
    expect(wcfwClientBoardColumn("update_information")).toBe("update_information");
    expect(wcfwClientBoardColumn("add_in_review_sheet")).toBe("add_in_review_sheet");
    expect(wcfwClientBoardColumn("won_lead")).toBe("family_mapping");
    expect(wcfwClientBoardColumn("request_documents")).toBe(WCFW_FROM_BEFORE);
    expect(wcfwClientBoardColumn("kyc_pending")).toBe(WCFW_FROM_BEFORE);
    expect(wcfwClientBoardColumn("mandate_create")).toBe(WCFW_FROM_BEFORE);
    expect(wcfwClientBoardColumn(null)).toBe("add_in_review_sheet");
    expect(wcfwClientBoardColumn("insurance_quote")).toBe("add_in_review_sheet");
  });
});

describe("Skip on We Care's lead journey", () => {
  it("starts on the step after the one being skipped", async () => {
    const { wcfwSkipSteps } = await import("@/lib/blueprints/wcfw-flow");
    expect(wcfwSkipSteps("new")?.start).toBe("meeting_scheduled");
    expect(wcfwSkipSteps("call_not_connected")?.start).toBe("meeting_scheduled");
    expect(wcfwSkipSteps("transaction_successful")).toEqual({ steps: ["won_lead"], start: "won_lead" });
  });

  it("offers only later lead steps, never a loop or a dead end", async () => {
    const { WCFW_MAIN_LINE, wcfwIndex, wcfwSkipSteps } = await import("@/lib/blueprints/wcfw-flow");
    for (const from of WCFW_ORDER.filter((k) => wcfwPhase(k) === "lead" && k !== "not_qualified")) {
      for (const k of wcfwSkipSteps(from)?.steps ?? []) {
        expect(wcfwIndex(k), `${from} → ${k}`).toBeGreaterThan(wcfwIndex(from));
        expect(wcfwPhase(k)).toBe("lead");
      }
    }
    expect(WCFW_MAIN_LINE).not.toContain("not_qualified");
    expect(WCFW_MAIN_LINE).not.toContain("mandate_reject");
  });

  it("is not offered on a won, closed, insurance or converted lead", async () => {
    const { wcfwSkipSteps } = await import("@/lib/blueprints/wcfw-flow");
    expect(wcfwSkipSteps("won_lead")).toBeNull();
    expect(wcfwSkipSteps("not_qualified")).toBeNull();
    expect(wcfwSkipSteps("new", "insurance")).toBeNull();
    expect(wcfwSkipSteps("family_mapping")).toBeNull();
  });
});
