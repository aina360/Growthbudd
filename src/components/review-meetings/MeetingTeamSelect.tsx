"use client";

/** The branch head's Team dropdown on Meetings (lib/review-meetings/team.ts). */

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SelectField } from "@/components/ui/SelectField";

export function MeetingTeamSelect({
  members, total, selected, me,
}: {
  members: Array<{ id: string; name: string; count: number; former: boolean }>;
  total: number;
  selected: string | null;
  me: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();

  function pick(id: string) {
    const next = new URLSearchParams(sp.toString());
    if (id) next.set("team", id);
    else next.delete("team");
    next.delete("upage");
    next.delete("ppage");
    router.push(`${pathname}?${next.toString()}`);
  }

  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span>Team</span>
      <SelectField size="sm" aria-label="Team" value={selected ?? ""} onChange={(e) => pick(e.target.value)} className="w-64">
        <option value="">{`All · ${total} scheduled`}</option>
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {`${m.name}${m.id === me ? " (me)" : ""}${m.former ? " (inactive)" : ""} · ${m.count} scheduled`}
          </option>
        ))}
      </SelectField>
    </div>
  );
}
