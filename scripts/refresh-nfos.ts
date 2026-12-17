/** Import the NFOs open on AMFI now (the worker does this daily). */
import { refreshNfos } from "@/lib/mf/nfo-feed";

refreshNfos()
  .then((r) => { console.log("[nfo-refresh]", r); process.exit(0); })
  .catch((e) => { console.error("[nfo-refresh] failed:", e?.message ?? e); process.exit(1); });
