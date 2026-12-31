"use client";

import { useEffect, useState } from "react";
import { useFirmFlag } from "@/components/common/FirmFlags";
import { TEAMS_MEETINGS_FLAG } from "@/lib/integrations/teams/rules";

/** Is an online meeting saved without a link given a Teams link? (The firm has the switch and is connected.) */
export function useTeamsLinks(): boolean {
  const flag = useFirmFlag(TEAMS_MEETINGS_FLAG);
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!flag) return;
    let live = true;
    fetch("/api/integrations/teams")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (live) setOn(j?.connected === true); })
      .catch(() => {});
    return () => { live = false; };
  }, [flag]);
  return flag && on;
}
