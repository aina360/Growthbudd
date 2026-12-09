/**
 * Who may cancel a leave. One rule for the screen (which rows offer Cancel) and
 * the API (which refuses). Plain module — imported by both.
 *
 *  · The person on leave, or an owner / branch head.
 *  · A pending request: at any time.
 *  · An approved leave: the person on leave up to and including the day it
 *    starts (India date). After that, days have been taken — cancelling would
 *    give them back to the balance and change the month's pay — so only an owner
 *    or branch head may.
 */

export type CancellableLeave = {
  status: string;
  employeeUserId: string;
  /** YYYY-MM-DD. */
  fromDate: string;
};

export type CancelCheck = { ok: true } | { ok: false; status: 400 | 403; reason: string };

export function leaveCancelCheck(
  leave: CancellableLeave,
  actor: { userId: string; isManager: boolean },
  /** Today in India, YYYY-MM-DD. */
  today: string,
): CancelCheck {
  if (leave.employeeUserId !== actor.userId && !actor.isManager) {
    return { ok: false, status: 403, reason: "You can only cancel your own leave." };
  }
  if (leave.status !== "requested" && leave.status !== "approved") {
    return { ok: false, status: 400, reason: `Request is already ${leave.status}.` };
  }
  if (leave.status === "approved" && !actor.isManager && leave.fromDate.slice(0, 10) < today) {
    return { ok: false, status: 400, reason: "This leave has already started. Ask an owner or branch head to cancel it." };
  }
  return { ok: true };
}
