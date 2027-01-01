import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ execute: vi.fn(), send: vi.fn(), log: [] as string[] }));
vi.mock("@/db/client", () => ({ withTenant: async (_id: string, fn: any) => {
  state.log.push("begin");
  const result = await fn({ execute: state.execute });
  state.log.push("commit");
  return result;
} }));
vi.mock("@/lib/push/expo", () => ({ sendPush: state.send }));
vi.mock("@/lib/notifications/create", () => ({ createNotification: vi.fn() }));
import { deliverMobileAlerts, isNight } from "../src/lib/notifications/mobile";
const tenant = "11111111-1111-4111-8111-111111111111";
const alert = { id: "22222222-2222-4222-8222-222222222222", user_id: "33333333-3333-4333-8333-333333333333", kind: "task.assigned", title: "Due task", body: null, link_url: "/dashboard/tasks" };
beforeEach(() => { state.execute.mockReset(); state.send.mockReset(); state.log.length = 0; });

it("commits the delivery claim before contacting the push service", async () => {
  state.execute.mockResolvedValueOnce({ rows: [alert] }).mockResolvedValue({ rows: [] });
  state.send.mockImplementation(async () => { state.log.push("send"); return { targeted: 1, sent: 1, disabled: 0 }; });
  expect(await deliverMobileAlerts(tenant)).toBe(1);
  expect(state.log).toEqual(["begin", "commit", "send", "begin", "commit"]);
  expect(state.send).toHaveBeenCalledWith(tenant, [alert.user_id], expect.objectContaining({ data: { notificationId: alert.id, url: alert.link_url } }));
});

it("does not send when no pending alert has an eligible device", async () => {
  state.execute.mockResolvedValue({ rows: [] });
  expect(await deliverMobileAlerts(tenant)).toBe(0);
  expect(state.send).not.toHaveBeenCalled();
});

it("does not retry an uncertain send or prevent processing subsequent alerts", async () => {
  state.execute.mockResolvedValueOnce({ rows: [alert, { ...alert, id: tenant }] }).mockResolvedValue({ rows: [] });
  state.send.mockRejectedValueOnce(new Error("timeout")).mockResolvedValue({ targeted: 1, sent: 1, disabled: 0 });
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await deliverMobileAlerts(tenant)).toBe(2);
  expect(state.send).toHaveBeenCalledTimes(2);
  error.mockRestore();
});

it("says many at once in one line, each person apart", async () => {
  const mine = Array.from({ length: 4 }, (_, i) => ({ ...alert, id: `m${i}`, title: `Alert ${i}` }));
  state.execute.mockResolvedValueOnce({ rows: [...mine, { ...alert, user_id: "other" }] }).mockResolvedValue({ rows: [] });
  state.send.mockResolvedValue({ targeted: 1, sent: 1, disabled: 0 });
  expect(await deliverMobileAlerts(tenant)).toBe(5);
  expect(state.send.mock.calls.map((c) => [c[1], c[2].title, c[2].body ?? null])).toEqual([
    [[alert.user_id], "4 new notifications", "Latest: Alert 3"], [["other"], "Due task", null],
  ]);
});

it("is silent at night, India time, unless a person chose the hour", async () => {
  expect([isNight(new Date("2027-01-01T16:29:00Z")), isNight(new Date("2027-01-01T16:30:00Z")), isNight(new Date("2027-01-02T01:29:00Z")), isNight(new Date("2027-01-02T01:30:00Z"))]).toEqual([false, true, true, false]);
  state.send.mockResolvedValue({ targeted: 1, sent: 1, disabled: 0 });
  for (const [kind, quiet] of [["sip.rejected", true], ["meeting.reminder", false]] as const) {
    state.execute.mockResolvedValueOnce({ rows: [{ ...alert, kind }] }).mockResolvedValue({ rows: [] });
    await deliverMobileAlerts(tenant, new Date("2027-01-01T20:00:00Z"));
    expect(state.send.mock.lastCall![2].quiet).toBe(quiet);
  }
});
