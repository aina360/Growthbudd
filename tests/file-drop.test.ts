import { describe, expect, it } from "vitest";
import { acceptsFile } from "@/lib/files/accepts";

const f = (name: string, type: string) => ({ name, type });

describe("a dropped file and the field's accept list", () => {
  it("takes anything when the field names no types", () => {
    expect(acceptsFile("", f("a.exe", "application/octet-stream"))).toBe(true);
  });

  it("matches extensions, wildcards and exact types, ignoring case", () => {
    expect(acceptsFile(".xlsx,.xls,.csv", f("Clients.XLSX", ""))).toBe(true);
    expect(acceptsFile(".xlsx,.xls,.csv", f("clients.pdf", "application/pdf"))).toBe(false);
    expect(acceptsFile("image/*", f("me.jpg", "image/jpeg"))).toBe(true);
    expect(acceptsFile("image/*", f("me.pdf", "application/pdf"))).toBe(false);
    expect(acceptsFile("application/pdf,.pdf", f("form.pdf", ""))).toBe(true);
    expect(acceptsFile("image/png,image/jpeg", f("sign.png", "image/png"))).toBe(true);
  });
});
