/**
 * Raw SQL rows come back untyped. Each query in the client login names the
 * columns it selects as a row type and reads them through these, so a typo in
 * a column name is a type error rather than an undefined at runtime.
 */
export type Num = string | number | null;
export type When = string | Date | null;

export function rowsOf<T>(r: { rows: unknown[] }): T[] {
  return r.rows as T[];
}

export function firstOf<T>(r: { rows: unknown[] }): T | undefined {
  return r.rows[0] as T | undefined;
}
