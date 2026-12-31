/** One request to the commission APIs; throws what the server said, in its own words. */
export async function send<T = { ok?: boolean }>(url: string, method: "GET" | "POST" | "PATCH" | "DELETE", body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  const res = await fetch(url, {
    method, cache: "no-store",
    ...(body === undefined ? {} : form ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? "That could not be done. Try again.");
  return j as T;
}
export const API = "/api/insurance/commissions";
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : "That could not be done. Try again.");
