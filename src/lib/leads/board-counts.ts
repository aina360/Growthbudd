/**
 * The Leads board loads only its top cards, so a column's figure cannot be the
 * number of cards it holds. These helpers turn the filter's full count per
 * stored stage into the count per column, by the board's own grouping rule.
 */
export type BoardStage = { key: string; aliases: readonly string[] };

/** The column a stored stage sits in; anything unknown sits in New. */
export function boardColumnKey(stages: readonly BoardStage[], stage: string | null | undefined): string {
  return stages.find((s) => s.key === stage || s.aliases.includes(stage ?? ""))?.key ?? "new";
}

export function countByColumn(stages: readonly BoardStage[], rows: readonly { stage: string | null; n: number }[]): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(stages.map((s) => [s.key, 0]));
  for (const r of rows) {
    const key = boardColumnKey(stages, r.stage);
    out[key] = (out[key] ?? 0) + Number(r.n);
  }
  return out;
}
