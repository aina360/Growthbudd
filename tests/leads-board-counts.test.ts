import { describe, expect, it } from "vitest";
import { boardColumnKey, countByColumn } from "@/lib/leads/board-counts";
import { LEAD_PIPELINE } from "@/lib/leads/stages";

const stages = LEAD_PIPELINE.map((s) => ({ key: s.key, aliases: s.members.filter((m) => m !== s.key) }));

describe("leads board column counts", () => {
  it("folds a loop stage into its column", () => {
    expect(boardColumnKey(stages, "call_not_connected")).toBe("call_done");
  });

  it("puts an empty or unknown stage in New, as the board does", () => {
    expect(boardColumnKey(stages, null)).toBe("new");
    expect(boardColumnKey(stages, "something_old")).toBe("new");
  });

  it("counts every lead once and gives an empty column zero", () => {
    const rows = [
      { stage: "new", n: 480 }, { stage: null, n: 2 },
      { stage: "call_done", n: 200 }, { stage: "call_not_connected", n: 54 },
    ];
    const c = countByColumn(stages, rows);
    expect(c.new).toBe(482);
    expect(c.call_done).toBe(254);
    expect(c.meeting_scheduled).toBe(0);
    expect(Object.values(c).reduce((a, b) => a + b, 0)).toBe(736);
  });
});
