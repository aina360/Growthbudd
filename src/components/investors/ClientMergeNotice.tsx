import Link from "next/link";
import { GitMerge } from "lucide-react";
import { formatDate } from "@/lib/format";
import { UnmergeButton } from "@/components/investors/MergePicker";
import type { MergeLink } from "@/lib/investors/merge-links";

/**
 * On the client page: "this record was merged into X" (the retired one) or "Y was merged into this
 * client" (the kept one), each with Unmerge for owners / branch heads — the place a wrong merge is
 * usually noticed. Server component; the button is the Merge history tab's own.
 */
export function ClientMergeNotice({ into, from, canUnmerge }: { into: MergeLink | null; from: MergeLink[]; canUnmerge: boolean }) {
  if (!into && from.length === 0) return null;
  const when = (l: MergeLink) => (l.mergedAt ? ` on ${formatDate(l.mergedAt)}` : "");
  const action = (l: MergeLink) =>
    canUnmerge && l.mergeId ? <UnmergeButton mergeId={l.mergeId} reversible={l.reversible} label="Unmerge" /> : null;
  return (
    <div role="status" className="rounded-lg border border-warning/50 bg-warning/5 px-4 py-3 text-sm print:hidden">
      {into && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2">
            <GitMerge className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              This record was merged into{" "}
              <Link href={`/dashboard/investors/${into.otherId}`} className="font-semibold hover:underline">{into.otherName}</Link>
              {when(into)}. Its folios and history are there now.
            </span>
          </span>
          {action(into)}
        </div>
      )}
      {from.map((l) => (
        <div key={l.mergeId ?? l.otherId} className="flex flex-wrap items-center justify-between gap-2 py-0.5">
          <span className="inline-flex items-center gap-2">
            <GitMerge className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              <Link href={`/dashboard/investors/${l.otherId}`} className="font-semibold hover:underline">{l.otherName}</Link>{" "}
              was merged into this client{when(l)}.
            </span>
          </span>
          {action(l)}
        </div>
      ))}
    </div>
  );
}
