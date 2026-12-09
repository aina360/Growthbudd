import { inr, inrFull, num, pct, text, arr, toNumber, toNumberOrNull, fmtDate, fmtTime, fmtDateTime, dateOr, monthLabel, timeAgo, titleCase, initials, parseDate, DASH } from "../format";

/** Production data is messy: every helper must survive every one of these. */
const JUNK: unknown[] = [null, undefined, "", "   ", "abc", NaN, Infinity, -Infinity, {}, [], [1], true, false, Object.create(null), "2026-13-45", "null", "NaN"];

describe("formatters never throw on messy server values", () => {
  it.each(JUNK.map((v) => [v]))("all helpers survive %p", (v) => {
    for (const f of [inr, inrFull, num, (x: unknown) => pct(x), text, arr, toNumber, toNumberOrNull, fmtDate, fmtTime, fmtDateTime, dateOr, monthLabel, timeAgo, titleCase, initials, parseDate]) {
      expect(() => f(v as any)).not.toThrow();
    }
  });
});

describe("a null is not a zero", () => {
  it("money prints a dash for absent values, ₹0 only for a real zero", () => {
    expect(inr(null)).toBe(DASH);
    expect(inr(undefined)).toBe(DASH);
    expect(inr("")).toBe(DASH);
    expect(inr("abc")).toBe(DASH);
    expect(inr(NaN)).toBe(DASH);
    expect(inr(0)).toBe("₹0");
    expect(inr("0")).toBe("₹0");
    expect(inrFull(null)).toBe(DASH);
    expect(num(undefined)).toBe(DASH);
    expect(pct(null)).toBe(DASH);
    expect(inr(null, "Not recorded")).toBe("Not recorded");
  });
  it("reads Postgres numerics sent as strings", () => {
    expect(inr("12500000.00")).toBe("₹1.25Cr");
    expect(inr("340000")).toBe("₹3.4L");
    expect(inr("₹1,23,456")).toBe("₹1.23L");
    expect(inrFull("1234567.4")).toBe("₹12,34,567");
    expect(inrFull(-1234)).toBe("-₹1,234");
    expect(num("124500")).toBe("1,24,500");
    expect(toNumber("1,000")).toBe(1000);
    expect(toNumberOrNull("12.5")).toBe(12.5);
    expect(toNumberOrNull(null)).toBeNull();
  });
  it("does not print -₹0 for a tiny negative", () => {
    expect(inr(-0.2)).toBe("₹0");
  });
  it("percent", () => {
    expect(pct(12)).toBe("12%");
    expect(pct("12.345")).toBe("12.3%");
    expect(pct(12.345, 2)).toBe("12.35%");
    expect(pct(50, 0)).toBe("50%");
  });
});

describe("text / arr", () => {
  it("never prints [object Object]", () => {
    expect(text({ a: 1 })).toBe(DASH);
    expect(text("Hi")).toBe("Hi");
    expect(text(5)).toBe("5");
    expect(text("  ")).toBe(DASH);
  });
  it("arr returns [] for anything not an array", () => {
    expect(arr(null)).toEqual([]);
    expect(arr({ length: 2 })).toEqual([]);
    expect(arr([1, 2])).toEqual([1, 2]);
  });
});

describe("dates", () => {
  it("absent dates", () => {
    expect(fmtDate(null)).toBe("");
    expect(fmtDate("0000-00-00")).toBe("");
    expect(dateOr(null)).toBe(DASH);
    expect(dateOr("2026-11-20")).toMatch(/20 Nov 2026/);
    expect(fmtDateTime({})).toBe("");
    expect(monthLabel(null)).toBe("");
    expect(monthLabel("garbage")).toBe("garbage");
    expect(monthLabel("2026-13")).toBe("2026-13");
  });
  it("timeAgo copes with the future and with Dates", () => {
    expect(timeAgo(Date.now() + 120_000)).toBe("just now");
    expect(timeAgo(new Date(Date.now() - 2 * 86_400_000))).toBe("2d ago");
  });
  it("falls back to a hand-built India date when Intl throws", () => {
    const spy = jest.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(() => { throw new RangeError("bad tz"); });
    const t = jest.spyOn(Date.prototype, "toLocaleTimeString").mockImplementation(() => { throw new RangeError("bad tz"); });
    try {
      expect(fmtDate("2026-11-20 20:00:00+00")).toBe("21 Nov 2026");
      expect(fmtTime("2026-11-20 03:30:00+00")).toBe("9:00 am");
      expect(monthLabel("2026-11")).toBe("November 2026");
    } finally {
      spy.mockRestore();
      t.mockRestore();
    }
  });
});

describe("labels", () => {
  it("titleCase / initials accept non-strings", () => {
    expect(titleCase(5)).toBe("5");
    expect(titleCase({})).toBe("");
    expect(titleCase(null)).toBe("");
    expect(initials(42)).toBe("?");
  });
});
