import { describe, expect, it } from "vitest";
import {
  ACTIVITIES, DEFAULT_COST_OF_HOUR, bandOf, costOfHour, income, parForBook,
} from "@/lib/evaluation/cost-of-hour";
import { costOfHourPayload, costOfHourSummary, scoreSentence } from "@/lib/evaluation/pdf-blocks";
import { rupeeShort, rupeeWords, rupees } from "@/lib/evaluation/format";

describe("cost of your hour — the reference sheet's example", () => {
  const inc = income(DEFAULT_COST_OF_HOUR);

  it("100 Cr AUM, 50 L SIP book, 0.75% trail", () => {
    expect(inc.fromAum).toBe(75_00_000);
    expect(inc.fromNewSips).toBe(2_25_000);
    expect(inc.yearly).toBe(77_25_000);
    expect(rupeeShort(inc.yearly)).toBe("₹77.25 L");
    expect(rupeeShort(inc.monthly)).toBe("₹6.44 L");
  });

  it("one hour at 132 hours a month is ₹4,877", () => {
    expect(rupees(inc.hourValue)).toBe("₹4,877");
  });

  it("new SIPs are about 3% of income", () => {
    expect(Math.round(inc.sipShare * 100)).toBe(3);
  });

  it("par for a 100 Cr book is 60", () => {
    expect(parForBook(1_000_000_000)).toBe(60);
  });

  it("the starting hours add up to the 132 planned, in the groups the sheet shows", () => {
    const c = costOfHour(DEFAULT_COST_OF_HOUR);
    expect(c.allocatedHours).toBe(132);
    expect(c.unplaced).toBe(0);
    expect(c.groups[0].hours).toBe(65);
    expect(c.groups[1].hours).toBe(43);
  });

  it("scores 84, an Owner, 24 above par", () => {
    const c = costOfHour(DEFAULT_COST_OF_HOUR);
    expect(c.score).toBe(84);
    expect(c.band).toBe("leveraged");
    expect(c.score! - c.par).toBe(24);
  });
});

describe("cost of your hour — score and par", () => {
  it("bands", () => {
    expect([bandOf(0), bandOf(39), bandOf(40), bandOf(59), bandOf(60), bandOf(100)]).toEqual([
      "trapped", "trapped", "stretched", "stretched", "leveraged", "leveraged",
    ]);
  });

  it("par rises with the size of the book and stays between 30 and 85", () => {
    expect(parForBook(100_000_000)).toBe(50);       // 10 Cr
    expect(parForBook(10_000_000_000)).toBe(70);    // 1000 Cr
    expect(parForBook(0)).toBe(30);
    expect(parForBook(1e15)).toBe(85);
  });

  it("all the hours on forms is a trapped desk", () => {
    const hours = Object.fromEntries(ACTIVITIES.map((a) => [a.key, 0]));
    hours.forms = 100;
    const c = costOfHour({ ...DEFAULT_COST_OF_HOUR, hours });
    expect(c.score).toBe(25);
    expect(c.band).toBe("trapped");
  });

  it("no hours placed gives no score, and no hour value when no hours are planned", () => {
    const c = costOfHour({ ...DEFAULT_COST_OF_HOUR, hours: {}, hoursPerMonth: 0 });
    expect(c.score).toBeNull();
    expect(c.band).toBeNull();
    expect(c.income.hourValue).toBe(0);
  });

  it("low-value hours are costed at the hour value", () => {
    const c = costOfHour(DEFAULT_COST_OF_HOUR);
    expect(c.lowHours).toBe(10 + 4 + 6 + 4);
    expect(Math.round(c.lowCost)).toBe(Math.round(24 * c.income.hourValue));
  });

  it("the score sentence says where you stand against par", () => {
    expect(scoreSentence(84, 60, "leveraged")).toContain("You are 24 above it.");
    expect(scoreSentence(50, 60, "stretched")).toContain("You are 10 below it.");
    expect(scoreSentence(60, 60, "leveraged")).toContain("exactly at par");
  });
});

describe("cost of your hour — PDF, copy and words", () => {
  it("builds the PDF blocks from the result", () => {
    const p = costOfHourPayload(DEFAULT_COST_OF_HOUR);
    expect(p.calcName).toBe("Cost of your hour");
    const stats = p.blocks.filter((b) => b.type === "stat").map((s: any) => s.value);
    expect(stats).toContain("₹77.25 L");
    expect(stats).toContain("₹4,877");
    expect(stats).toContain("84 (Owner)");
    expect(p.blocks.filter((b) => b.type === "table")).toHaveLength(3);
  });

  it("the summary names the hour value", () => {
    expect(costOfHourSummary(DEFAULT_COST_OF_HOUR)).toContain("One hour is worth: ₹4,877");
  });

  it("rupee words", () => {
    expect(rupeeWords(83_400_000)).toBe("8.34 Crore");
    expect(rupeeWords(3_000_000)).toBe("30 Lakh");
    expect(rupeeWords(10_000)).toBe("10 Thousand");
    expect(rupeeWords(500)).toBe("500");
  });
});
