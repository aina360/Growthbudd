/** How a typed search finds a person: a phone however it is spaced, a name in any word order. */
import { sql, type SQL } from "drizzle-orm";

/** The last ten digits when what was typed is a phone number ("+91 98123 45602", "09812345602"), else null. */
export function phoneTail(q: string): string | null {
  if (!/^[\d\s()+.-]+$/.test(q)) return null;
  const digits = q.replace(/[^0-9]/g, "");
  return digits.length >= 7 ? digits.slice(-10) : null;
}

/** ` OR <the column's digits hold that number>`, or nothing when no phone was typed. */
export function orPhoneMatches(column: SQL, q: string): SQL {
  const tail = phoneTail(q);
  return tail ? sql` OR regexp_replace(COALESCE(${column}, ''), '[^0-9]', '', 'g') LIKE ${`%${tail}%`}` : sql``;
}

/** Every word typed is in the name: "patel priya" finds Priya Patel. */
export function nameMatches(column: SQL, q: string): SQL {
  const words = q.split(/\s+/).filter(Boolean).slice(0, 6);
  return sql`(${sql.join(words.map((w) => sql`${column} ILIKE ${`%${w}%`}`), sql` AND `)})`;
}
