import { describe, expect, it } from "vitest";
import { primaryRoleLabel } from "@/lib/auth/rbac";

// The name under a person's photo: a branch head reads as one whatever else they also do.
describe("profile role label", () => {
  it("shows Branch Head for a branch head with other roles", () => {
    for (const other of ["rm", "back_office", "ops", "compliance", "marketing", "insurance_team", "service_team", "team_member"]) {
      expect(primaryRoleLabel([other, "branch_head"])).toBe("Branch Head");
    }
  });

  it("keeps Owner / Admin above it, and leaves everyone else as before", () => {
    expect(primaryRoleLabel(["branch_head", "owner"])).toBe("MFD Owner / Admin");
    expect(primaryRoleLabel(["rm", "back_office"])).toBe("Back Office Executive");
    expect(primaryRoleLabel(["rm"])).toBe("Relationship Manager");
  });
});
