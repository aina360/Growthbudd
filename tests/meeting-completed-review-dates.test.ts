/**
 * A completed meeting is the client's review — whenever it is recorded.
 *
 * A meeting entered as already completed (New meeting form, Excel import)
 * never ran the completion automations, so the client stayed "review due" on
 * their page, the dashboards and the reports. These guard the rule the fix
 * relies on: review dates move FORWARD only, from the meeting's own date, and
 * a meeting marked done ahead of its booked time counts as today.
 *
 * Needs a migrated Postgres: set TEST_DATABASE_URL. Skipped otherwise.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("completing a meeting moves the client's review", () => {
  let withSystem: typeof import("@/db/client").withSystem;
  let schema: typeof import("@/db/schema");
  let eq: typeof import("drizzle-orm").eq;
  let applyMeetingCompleted: typeof import("@/lib/review-meetings/complete").applyMeetingCompleted;
  let unwindMeetingReview: typeof import("@/lib/review-meetings/complete").unwindMeetingReview;
  const done: Array<typeof import("@/db/schema").reviewMeetings.$inferSelect> = [];

  const tenant = randomUUID();
  const rm = randomUUID();
  const client = randomUUID();
  const day = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);

  const load = async () =>
    withSystem(async (tx) => {
      const [r] = await tx
        .select({ last: schema.investors.lastReviewAt, next: schema.investors.nextReviewAt })
        .from(schema.investors)
        .where(eq(schema.investors.id, client));
      return r;
    });

  /** Insert a completed meeting on `on` and run the completion, as the create route does. */
  const complete = async (on: Date) =>
    withSystem(async (tx) => {
      const id = randomUUID();
      await tx.insert(schema.reviewMeetings).values({
        id, tenantId: tenant, investorId: client, rmId: rm, category: "follow_up",
        meetingType: "portfolio_review", meetingMode: "office", meetingDate: on, status: "completed",
      } as any);
      const [row] = await tx.select().from(schema.reviewMeetings).where(eq(schema.reviewMeetings.id, id));
      await applyMeetingCompleted(tx, { tenantId: tenant, actorId: rm, before: row, reviewedAt: on });
      done.push(row);
    });

  /** Cancel a completed meeting, as DELETE / a status change does. */
  const undo = async (row: (typeof done)[number]) =>
    withSystem(async (tx) => {
      await tx.update(schema.reviewMeetings).set({ status: "cancelled" } as any).where(eq(schema.reviewMeetings.id, row.id));
      await unwindMeetingReview(tx, tenant, row);
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    schema = await import("@/db/schema");
    ({ eq } = await import("drizzle-orm"));
    ({ applyMeetingCompleted, unwindMeetingReview } = await import("@/lib/review-meetings/complete"));

    await withSystem(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: tenant, legalName: "Review Test", displayName: "Review Test", arn: `ARN-RV-${tenant.slice(0, 6)}`,
      } as any);
      await tx.insert(schema.users).values({
        id: rm, tenantId: tenant, email: `rm-${rm.slice(0, 8)}@example.test`, name: "Test RM", status: "active",
      } as any);
      await tx.insert(schema.investors).values({
        id: client, tenantId: tenant, name: "Meena Patel", rmId: rm, reviewFrequency: "quarterly",
        lastReviewAt: new Date("2026-01-10T05:30:00Z"), nextReviewAt: new Date("2026-04-10T05:30:00Z"),
      } as any);
    });
  });

  afterAll(async () => {
    try {
      await withSystem(async (tx) => {
        for (const t of [schema.tasks, schema.reviewMeetings, schema.auditLog] as any[]) {
          await tx.delete(t).where(eq(t.tenantId, tenant));
        }
        await tx.delete(schema.investors).where(eq(schema.investors.id, client));
        await tx.delete(schema.users).where(eq(schema.users.id, rm));
        await tx.delete(schema.tenants).where(eq(schema.tenants.id, tenant));
      });
    } catch {
      /* best effort */
    }
  });

  it("takes the meeting's date as the last review and the cadence from it", async () => {
    await complete(new Date("2026-11-20T05:30:00Z"));
    const r = await load();
    expect(day(r.last)).toBe("2026-11-20");
    expect(day(r.next)).toBe("2027-02-20"); // quarterly, from the meeting — not from today
  });

  it("never pulls the review back for an older meeting logged later", async () => {
    await complete(new Date("2026-08-01T05:30:00Z"));
    const r = await load();
    expect(day(r.last)).toBe("2026-11-20");
    expect(day(r.next)).toBe("2027-02-20");
  });

  it("counts a meeting marked done ahead of its booked time as reviewed today", async () => {
    const ahead = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    await complete(ahead);
    const r = await load();
    expect(day(r.last)).toBe(day(new Date()));
    expect(new Date(r.last as any).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("gives the review back when the latest completed meeting is cancelled", async () => {
    await undo(done[2]); // the one marked done ahead of time
    const r = await load();
    expect(day(r.last)).toBe("2026-11-20");
    expect(day(r.next)).toBe("2027-02-20");
  });

  it("falls back to the meeting before it, and leaves an unrelated older review alone", async () => {
    await undo(done[0]); // 2026-11-20
    let r = await load();
    expect(day(r.last)).toBe("2026-08-01");
    expect(day(r.next)).toBe("2026-11-01");
    // Cancelling the old one again finds a review it did not write: nothing moves.
    await undo(done[2]);
    r = await load();
    expect(day(r.last)).toBe("2026-08-01");
  });

  it("books the next review by itself only while the firm has that on", async () => {
    const { and, sql } = await import("drizzle-orm");
    const { autoNextReviewOn, setAutoNextReview } = await import("@/lib/review-meetings/auto-next");
    const booked = () => withSystem((tx) => tx.select({ id: schema.reviewMeetings.id }).from(schema.reviewMeetings)
      .where(and(eq(schema.reviewMeetings.tenantId, tenant), eq(schema.reviewMeetings.status, "scheduled"))));
    const review = (daysAgo: number) => withSystem(async (tx) => {
      const id = randomUUID(), on = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
      const [row] = await tx.insert(schema.reviewMeetings).values({
        id, tenantId: tenant, investorId: client, rmId: rm, category: "review", meetingType: "portfolio_review", meetingMode: "office", meetingDate: on, status: "completed",
      } as any).returning();
      await applyMeetingCompleted(tx, { tenantId: tenant, actorId: rm, before: row, reviewedAt: on });
      return row;
    });

    await withSystem((tx) => setAutoNextReview(tx, tenant, false));
    await review(1);
    expect(await booked()).toHaveLength(0);
    // The client still comes up as due when the date arrives.
    expect(new Date((await load()).next as any).getTime()).toBeGreaterThan(Date.now());

    await withSystem((tx) => tx.execute(sql`UPDATE tenants SET feature_flags = feature_flags - 'autoNextReview' WHERE id = ${tenant}::uuid`));
    expect(await withSystem((tx) => autoNextReviewOn(tx, tenant))).toBe(true);
    const today = await review(0);
    expect(await booked()).toHaveLength(1);
    // Marked done by mistake and undone: the review it booked goes with it.
    await undo(today);
    expect(await booked()).toHaveLength(0);
  });
});
