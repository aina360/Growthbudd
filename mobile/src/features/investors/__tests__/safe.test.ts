import { asArray, asObject, numOrNull, moneyOrDash, textOf, safeTitle, barPct, validDate } from "../safe";

describe("client screen safe readers", () => {
  test("asArray keeps arrays, drops holes, and turns anything else into []", () => {
    expect(asArray([1, null, 2, undefined])).toEqual([1, 2]);
    expect(asArray({ 0: "a", length: 1 })).toEqual([]);
    expect(asArray("abc")).toEqual([]);
    expect(asArray(null)).toEqual([]);
  });

  test("asObject only passes plain objects", () => {
    expect(asObject({ a: 1 })).toEqual({ a: 1 });
    expect(asObject([1])).toEqual({});
    expect(asObject("x")).toEqual({});
    expect(asObject(null)).toEqual({});
  });

  test("numOrNull reads Postgres numerics and refuses junk", () => {
    expect(numOrNull("1234.50")).toBe(1234.5);
    expect(numOrNull(0)).toBe(0);
    expect(numOrNull("")).toBeNull();
    expect(numOrNull(null)).toBeNull();
    expect(numOrNull("abc")).toBeNull();
    expect(numOrNull(true)).toBeNull();
    expect(numOrNull(NaN)).toBeNull();
  });

  test("moneyOrDash: a null is not a zero", () => {
    expect(moneyOrDash(null)).toBe("—");
    expect(moneyOrDash("")).toBe("—");
    expect(moneyOrDash("abc")).toBe("—");
    expect(moneyOrDash(0)).toBe("₹0");
    expect(moneyOrDash("250000")).toBe("₹2.5L");
  });

  test("textOf never returns an object", () => {
    expect(textOf("a")).toBe("a");
    expect(textOf(5)).toBe("5");
    expect(textOf(null, "—")).toBe("—");
    expect(textOf({ label: "Yes" })).toBe("Yes");
    expect(textOf({ deep: { x: 1 } }, "—")).toBe("—");
    expect(textOf(["a", { name: "b" }])).toBe("a, b");
    expect(textOf(true)).toBe("Yes");
  });

  test("safeTitle survives non-strings", () => {
    expect(safeTitle("held_elsewhere")).toBe("Held Elsewhere");
    expect(safeTitle(42)).toBe("42");
    expect(safeTitle(null)).toBe("");
    expect(safeTitle({ a: 1 })).toBe("");
  });

  test("barPct clamps to 0–100 and maps junk to 0", () => {
    expect(barPct("45.5")).toBe(45.5);
    expect(barPct(140)).toBe(100);
    expect(barPct(-3)).toBe(0);
    expect(barPct("NaN")).toBe(0);
    expect(barPct(undefined)).toBe(0);
  });

  test("validDate refuses Invalid Date", () => {
    expect(validDate("2026-01-05")?.toISOString().slice(0, 10)).toBe("2026-01-05");
    expect(validDate("not a date")).toBeNull();
    expect(validDate(null)).toBeNull();
    expect(validDate("")).toBeNull();
  });
});
