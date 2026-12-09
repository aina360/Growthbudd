/**
 * One card per insured member: the cover lines and optional covers stay in the
 * same two lists as before, matched to a member by name.
 */
import { describe, expect, it } from "vitest";
import {
  addOptionalCover, asksCoverSum, coverLinesOf, memberIndexOf, removeMemberCovers, removeOptionalCover,
  renameMemberCovers, renameOptionalCover, setCoverLine, setOptionalCover, splitCoverLines, splitOptionalCovers,
} from "@/lib/insurance/member-covers";

const names = ["Harshad Ashar", "Neha Ashar"];

describe("which member a row belongs to", () => {
  it("reads case, spacing, word order and honorifics", () => {
    expect(memberIndexOf(names, "  harshad   ASHAR ")).toBe(0);
    expect(memberIndexOf(names, "Mrs. Ashar Neha")).toBe(1);
  });

  it("matches nobody for another name, a blank one or an unclear one", () => {
    expect(memberIndexOf(names, "Keval Ashar")).toBe(-1);
    expect(memberIndexOf(names, "")).toBe(-1);
    expect(memberIndexOf(["Neha Ashar", "Ashar Neha"], "Dr Neha Ashar")).toBe(-1);
  });
});

describe("cover lines", () => {
  const lines = [{ memberName: "Neha Ashar", cover: "Base" }, { memberName: "All members", cover: "Floater" }];

  it("gives each member their own and keeps the rest apart", () => {
    expect(coverLinesOf(lines, names, 1)).toEqual([{ line: lines[0], at: 0 }]);
    expect(coverLinesOf(lines, names, 0)).toEqual([]);
    expect(splitCoverLines(lines, names).others).toEqual([lines[1]]);
  });

  it("makes a member's first line when something is typed", () => {
    expect(setCoverLine(lines, null, names[0], "cb", "")).toBe(lines);
    expect(setCoverLine(lines, null, names[0], "cb", "10%")[2]).toEqual({ memberName: "Harshad Ashar", cb: "10%" });
    expect(setCoverLine(lines, 0, names[1], "cb", "5%")[0]).toEqual({ memberName: "Neha Ashar", cover: "Base", cb: "5%" });
  });

  it("asks the cover's sum insured once on an Individual policy", () => {
    const member = { sumInsured: "5,00,000" };
    expect(asksCoverSum(false, 0, undefined, member)).toBe(true);
    expect(asksCoverSum(true, 0, undefined, member)).toBe(false);
    expect(asksCoverSum(true, 0, { sumInsured: "500000" }, member)).toBe(false);
    // A different figure on record is never hidden; nor is a second cover's.
    expect(asksCoverSum(true, 0, { sumInsured: "300000" }, member)).toBe(true);
    expect(asksCoverSum(true, 1, undefined, member)).toBe(true);
  });
});

describe("optional covers", () => {
  it("names a cover once for every member and takes each one's figure", () => {
    const added = addOptionalCover([], names);
    expect(added).toEqual([{ member: names[0], "New cover": "" }, { member: names[1], "New cover": "" }]);
    const renamed = renameOptionalCover(added, "New cover", "Maternity");
    expect(splitOptionalCovers(renamed, names).covers).toEqual(["Maternity"]);
    expect(setOptionalCover(renamed, names, 1, "Maternity", "50000")[1]).toEqual({ member: names[1], Maternity: "50000" });
  });

  it("keeps the column order and refuses a blank or used name", () => {
    const rows = [{ member: names[0], A: "1", B: "2" }];
    expect(Object.keys(renameOptionalCover(rows, "A", "C")[0])).toEqual(["member", "C", "B"]);
    expect(renameOptionalCover(rows, "A", "B")).toBe(rows);
    expect(renameOptionalCover(rows, "A", "  ")).toBe(rows);
    expect(renameOptionalCover(rows, "A", "member")).toBe(rows);
  });

  it("drops the rows with the last cover", () => {
    expect(removeOptionalCover([{ member: names[0], A: "1" }], "A")).toEqual([]);
  });

  it("reads the older cover-per-line shape", () => {
    const split = splitOptionalCovers([{ cover: "OPD", memberName: "Neha Ashar", sumInsured: "10000" }], names);
    expect(split.byMember.get(1)).toEqual({ member: "Neha Ashar", OPD: "10000" });
  });

  it("lists a row nobody owns", () => {
    const split = splitOptionalCovers([{ member: "Keval Ashar", OPD: "1" }], names);
    expect(split.byMember.size).toBe(0);
    expect(split.others).toHaveLength(1);
  });
});

describe("a member changes", () => {
  const covers = {
    sumInsuredCovers: [{ memberName: "Harshad V Ashar", cover: "Base" }, { memberName: "Neha Ashar", cover: "Base" }],
    optionalCovers: [{ member: "Harshad V Ashar", OPD: "1" }, { member: "Neha Ashar", OPD: "2" }],
  };
  const read = ["Harshad V Ashar", "Neha Ashar"];

  it("moves their details to the client's name", () => {
    const next = renameMemberCovers(covers, read, 0, "Harshad Ashar");
    expect(next.sumInsuredCovers[0].memberName).toBe("Harshad Ashar");
    expect(next.optionalCovers[0]).toEqual({ member: "Harshad Ashar", OPD: "1" });
    expect(next.sumInsuredCovers[1]).toBe(covers.sumInsuredCovers[1]);
  });

  it("removes their details with them", () => {
    const next = removeMemberCovers(covers, read, 1);
    expect(next.sumInsuredCovers).toEqual([covers.sumInsuredCovers[0]]);
    expect(next.optionalCovers).toEqual([covers.optionalCovers[0]]);
  });

  it("keeps them when another row has the same name", () => {
    expect(removeMemberCovers(covers, ["Neha Ashar", "Neha Ashar"], 1)).toBe(covers);
  });
});
