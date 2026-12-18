import { describe, expect, it } from "vitest";
import { groupLeads } from "@/lib/data-cleanup/lead-duplicates";

const lead = (id: string, o: Partial<Parameters<typeof groupLeads>[0][number]> = {}) => ({
  id,
  name: `Lead ${id}`,
  phone: null,
  altPhone: null,
  email: null,
  altEmail: null,
  pan: null,
  stage: "new",
  owner: null,
  createdAt: `2026-12-0${id.length}T00:00:00.000Z`,
  converted: false,
  ...o,
});

describe("groupLeads", () => {
  it("joins leads on the same mobile written differently", () => {
    const g = groupLeads([lead("a", { phone: "+91 98250 11111" }), lead("b", { phone: "9825011111" }), lead("c", { phone: "9825022222" })]);
    expect(g).toHaveLength(1);
    expect(g[0].members.map((m) => m.id).sort()).toEqual(["a", "b"]);
    expect(g[0].reason).toBe("Same mobile");
  });

  it("joins transitively across mobile, email and PAN", () => {
    const g = groupLeads([
      lead("a", { phone: "9825011111" }),
      lead("b", { phone: "9825011111", email: "Ravi@Gmail.com" }),
      lead("c", { altEmail: "ravi@gmail.com", pan: "ABCDE1234F" }),
      lead("d", { pan: "abcde1234f" }),
    ]);
    expect(g).toHaveLength(1);
    expect(g[0].members).toHaveLength(4);
  });

  it("matches the other mobile slot", () => {
    const g = groupLeads([lead("a", { phone: "9825011111" }), lead("b", { altPhone: "09825011111" })]);
    expect(g).toHaveLength(1);
  });

  it("keeps a pair marked not-duplicates apart", () => {
    const g = groupLeads([lead("a", { phone: "9825011111" }), lead("b", { phone: "9825011111" })], new Set(["a|b"]));
    expect(g).toHaveLength(0);
  });

  it("puts a converted lead first, as the one to keep", () => {
    const g = groupLeads([lead("a", { phone: "9825011111" }), lead("bb", { phone: "9825011111", converted: true })]);
    expect(g[0].members[0].id).toBe("bb");
  });

  it("ignores blanks and invalid PANs", () => {
    expect(groupLeads([lead("a", { pan: "NA" }), lead("b", { pan: "NA" }), lead("c"), lead("d")])).toHaveLength(0);
  });
});
