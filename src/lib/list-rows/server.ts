import { cookies } from "next/headers";
import { parseRows, rowsCookieName } from "./core";

/** How many rows this person wants on this list; `fallback` until they choose. */
export async function rowsPerPage(list: string, fallback: number): Promise<number> {
  return parseRows((await cookies()).get(rowsCookieName(list))?.value, fallback);
}
