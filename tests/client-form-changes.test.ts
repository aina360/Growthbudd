/**
 * Saving the client form over a record that changed while it was open
 * (2026-12-17): only what was edited is written, so nothing is refused and the
 * newer values stay.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { changedFields, mergeAddress } from "@/lib/investors/form-changes";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("changed fields", () => {
  const opened = { name: "Explore", phone: null, notes: "", nominees: [{ name: "Ria", relation: undefined }], reviewFrequency: "monthly", reviewFrequencyDays: null };

  it("sends only what was edited", () => {
    const now = { ...opened, nominees: [{ name: "Ria" }], notes: "IN PROCESS" };
    expect(changedFields(opened, now)).toEqual({ notes: "IN PROCESS" });
    // Untouched, the form writes nothing at all.
    expect(changedFields(opened, { ...opened })).toEqual({});
  });

  it("keeps a cleared value, and leaves out one the form would not send", () => {
    expect(changedFields({ phone: "9876543210", segmentTag: "HNI" }, { phone: null, segmentTag: undefined })).toEqual({ phone: null });
  });

  it("sends the two halves of one dropdown together", () => {
    const now = { ...opened, reviewFrequency: "quarterly" };
    expect(changedFields(opened, now, [["reviewFrequency", "reviewFrequencyDays"]])).toEqual({ reviewFrequency: "quarterly", reviewFrequencyDays: null });
  });
});

describe("address", () => {
  const opened = { city: "Surat", pincode: "395001" };

  it("puts only the edited parts over the address on file", () => {
    // A registrar import corrected the pincode while the form was open.
    const onFile = { city: "Surat", pincode: "395007", state: "Gujarat" };
    expect(mergeAddress(onFile, opened, { city: "Navsari", pincode: "395001" })).toEqual({ city: "Navsari", pincode: "395007", state: "Gujarat" });
  });

  it("removes a part that was cleared on the form", () => {
    expect(mergeAddress({ ...opened }, opened, { pincode: "395001" })).toEqual({ pincode: "395001" });
  });
});

describe("wiring", () => {
  it("does not refuse a save because the record moved on", () => {
    const route = read("src/app/api/investors/[id]/route.ts");
    const form = read("src/components/investors/ClientDetailsForm.tsx");
    for (const text of [route, form]) expect(text).not.toContain("expectedUpdatedAt");
    expect(form).toContain("changedFields(payloadOf(opened)");
    expect(route).toContain("mergeAddress(before.address, addressAsOpened, fields.address)");
  });
});
