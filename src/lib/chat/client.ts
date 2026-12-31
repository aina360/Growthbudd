/** Team Chat — what the panel's screens share: calls, times, icons' words. Client only. */

export async function api<T>(path: string, init?: { method: string; json?: unknown; form?: FormData }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/chat${path}`, {
      method: init?.method ?? "GET",
      cache: "no-store",
      ...(init?.form ? { body: init.form } : init?.json !== undefined ? { body: JSON.stringify(init.json), headers: { "content-type": "application/json" } } : {}),
    });
  } catch {
    throw Object.assign(new Error("No connection. Try again."), { status: 0 });
  }
  const j = await res.json().catch(() => null);
  if (!res.ok) {
    const said = typeof j?.error === "string" && j.error !== "internal" ? j.error : res.status === 413 ? "Files in one message can be 25 MB together." : "Something went wrong. Try again.";
    throw Object.assign(new Error(said), { status: res.status });
  }
  return j as T;
}

export const problem = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

/** Runs `fn` now and again every `front` ms (`back` while the tab is behind), one at a time, and at once when the tab returns. */
export function poll(fn: () => Promise<unknown>, front: number, back: number): () => void {
  let stopped = false;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const go = async () => {
    if (stopped || running) return;
    running = true;
    clearTimeout(timer);
    try { await fn(); } catch { /* the next round tries again */ }
    running = false;
    if (!stopped) timer = setTimeout(go, document.hidden ? back : front);
  };
  const onShow = () => { if (!document.hidden) void go(); };
  document.addEventListener("visibilitychange", onShow);
  void go();
  return () => { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onShow); };
}

const IST = "Asia/Kolkata";
export const dayKey = (iso: string | Date) => new Date(iso).toLocaleDateString("en-CA", { timeZone: IST });
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" });

export function dayLabel(iso: string): string {
  const now = new Date();
  if (dayKey(iso) === dayKey(now)) return "Today";
  if (dayKey(iso) === dayKey(new Date(now.getTime() - 86_400_000))) return "Yesterday";
  const sameYear = dayKey(iso).slice(0, 4) === dayKey(now).slice(0, 4);
  return new Date(iso).toLocaleDateString("en-IN", { timeZone: IST, day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}
export const listTime = (iso: string) => (dayKey(iso) === dayKey(new Date()) ? clock(iso) : dayLabel(iso));

export function fileSize(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
