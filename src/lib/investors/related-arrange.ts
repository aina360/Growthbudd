/**
 * The viewer's arrangement of the client page's related lists ("Arrange" on
 * the side list, We Care): their own order, and lists they have hidden. Kept
 * in this browser per person (useRelatedArrangement, ClientRelatedList).
 * Plain module so the side list, the cards and tests share one rule.
 */
import type { RelatedItem } from "@/lib/investors/related-counts";

export type Arrangement = { order: string[]; hidden: string[] };

/** Items in the viewer's order (lists not yet arranged keep their default place), hidden ones out. */
export function arrangeItems(items: RelatedItem[], arr: Arrangement, includeHidden = false): RelatedItem[] {
  const rank = new Map(arr.order.map((k, n) => [k, n]));
  const base = new Map(items.map((it, n) => [it.key, n]));
  return [...items]
    .filter((it) => includeHidden || !arr.hidden.includes(it.key))
    .sort((a, b) => {
      const ra = rank.get(a.key), rb = rank.get(b.key);
      if (ra != null && rb != null) return ra - rb;
      return (base.get(a.key) ?? 0) - (base.get(b.key) ?? 0);
    });
}

