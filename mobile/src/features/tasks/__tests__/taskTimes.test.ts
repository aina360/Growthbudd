import { dueFromNow } from "../task-times";

const NOW = Date.parse("2026-12-31T05:37:00Z"); // 11:07 am in India

test("due is 15 minutes from now, on the entry date", () => {
  expect(dueFromNow(undefined, NOW)).toBe("2026-12-31T11:22");
  expect(dueFromNow("2026-12-31", NOW)).toBe("2026-12-31T11:22");
  expect(dueFromNow("2027-01-04", NOW)).toBe("2027-01-04T11:22");
});

test("in the last quarter hour of the day it runs into the next", () => {
  expect(dueFromNow("2026-12-31", Date.parse("2026-12-31T18:20:00Z"))).toBe("2027-01-01T00:05");
});
