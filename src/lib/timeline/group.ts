/**
 * How a timeline popup stacks its lines: under each day, what ONE person did in
 * one minute (the time shown on screen) is a single entry. Somebody else's
 * update in the same minute is its own entry. Pure (tests/timeline-group.test.ts).
 */

const TZ = "Asia/Kolkata";

export const fmtDay = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));

export const fmtTime = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: true })
    .format(new Date(iso))
    .toUpperCase();

export type TimelineGroup<T> = { key: string; at: string; time: string; actor: string; items: T[] };
export type TimelineDay<T> = { day: string; groups: TimelineGroup<T>[] };

/** `items` come newest first and keep that order, within an entry too. */
export function groupByDayAndPerson<T extends { key: string; at: string; actor: string }>(items: T[]): TimelineDay<T>[] {
  const days: TimelineDay<T>[] = [];
  for (const item of items) {
    const day = fmtDay(item.at);
    const time = fmtTime(item.at);
    let last = days[days.length - 1];
    if (!last || last.day !== day) days.push((last = { day, groups: [] }));
    const group = last.groups.find((g) => g.time === time && g.actor === item.actor);
    if (group) group.items.push(item);
    else last.groups.push({ key: item.key, at: item.at, time, actor: item.actor, items: [item] });
  }
  return days;
}
