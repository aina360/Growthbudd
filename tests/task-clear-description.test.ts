import { describe, expect, it } from "vitest";
import { describeChanges } from "@/lib/tasks/history-format";

const lookups = { users: new Map<string, string>(), records: new Map<string, string>() };

describe("a removed task description on the Timeline", () => {
  it("keeps the old words and reads as gone", () => {
    expect(describeChanges({ description: { from: "Khushi", to: null } }, lookups)).toEqual([
      { field: "description", label: "Description", from: "Khushi", to: null, kind: "set" },
    ]);
  });
});
