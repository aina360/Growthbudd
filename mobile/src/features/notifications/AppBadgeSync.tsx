/**
 * Keeps the app-icon badge equal to the bell's unread count — the server's own
 * `unreadCount` (it sees past the 50-row page). Reading one, "Mark all read" or
 * the 5-minute refresh updates it; at 0 the badge clears. Mounted once, inside
 * the signed-in shell; the shell clears the badge on sign-out.
 */

import { useEffect } from "react";
import { setAppBadgeCount } from "../../lib/push";
import { useNotifications, unreadCount } from "./api";

export function AppBadgeSync(): null {
  const { data } = useNotifications();
  const count = data ? unreadCount(data) : null;
  useEffect(() => {
    if (count != null) void setAppBadgeCount(count);
  }, [count]);
  return null;
}
