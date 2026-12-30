/** Deleting a tag: the Owner / Admin only, on the server and in the dropdown. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mayDeleteTags } from "@/lib/tags/core";

const read = (p: string) => readFileSync(p, "utf8");

describe("deleting a tag", () => {
  it("is the Owner / Admin's alone", () => {
    expect(mayDeleteTags(["owner"])).toBe(true);
    for (const role of ["branch_head", "relationship_manager", "ops", "compliance", "marketing"]) {
      expect(mayDeleteTags([role])).toBe(false);
    }
  });

  it("is refused by the API before anything is changed", () => {
    const route = read("src/app/api/tags/route.ts");
    const del = route.slice(route.indexOf("export async function DELETE"));
    expect(del.indexOf("mayDeleteTags(session.roles)")).toBeGreaterThan(0);
    expect(del.indexOf("mayDeleteTags(session.roles)")).toBeLessThan(del.indexOf("deleteTag("));
    expect(del).toContain("status: 403");
  });

  it("shows the icon only to someone who may, and asks first", () => {
    const input = read("src/components/tags/TagInput.tsx");
    expect(input).toContain("{firm.canDelete && (");
    expect(input.indexOf("await confirmDialog(")).toBeLessThan(input.indexOf('method: "DELETE"'));
  });
});
