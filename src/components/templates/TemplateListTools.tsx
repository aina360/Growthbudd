"use client";

/**
 * The template list's row tools (2026-12-19): the favourite star and the
 * preview drawer — the email exactly as it renders, with Edit / Duplicate and
 * the folder and audience, which can be changed here without a new version.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Copy, Eye, Loader2, Pencil, Star } from "lucide-react";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/Sheet";
import { SelectField } from "@/components/ui/SelectField";
import { buttonClass } from "@/components/ui/button-class";
import { notify } from "@/components/ui/Toast";
import { renderEmailHtml, substituteVariables, type RenderContext } from "@/lib/email-designer/render";
import { TEMPLATE_AUDIENCES } from "@/components/templates/TemplateSettingsPanel";

export function FavouriteStar({ id, on, name }: { id: string; on: boolean; name: string }) {
  const router = useRouter();
  const [fav, setFav] = useState(on);
  const [busy, setBusy] = useState(false);
  useEffect(() => setFav(on), [on]);

  async function toggle() {
    const next = !fav;
    setFav(next);
    setBusy(true);
    try {
      const r = await fetch(`/api/templates/${id}/favourite`, { method: next ? "POST" : "DELETE" });
      if (!r.ok) throw new Error();
      router.refresh();
    } catch {
      setFav(!next);
      notify.error("Could not update your favourites");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      aria-pressed={fav}
      aria-label={fav ? `Remove ${name} from favourites` : `Add ${name} to favourites`}
      title={fav ? "Favourite" : "Add to favourites"}
      className="btn-icon text-muted-foreground hover:text-warning"
    >
      <Star className={`size-4 ${fav ? "fill-warning text-warning" : ""}`} />
    </button>
  );
}

type Loaded = {
  name: string;
  channel: string;
  status: string;
  folder: string | null;
  audience: string | null;
  body: any;
};

export function TemplatePreviewButton({
  id,
  name,
  canEdit,
  folders,
}: {
  id: string;
  name: string;
  canEdit: boolean;
  folders: string[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-icon text-muted-foreground" aria-label={`Preview ${name}`} title="Preview">
        <Eye className="size-4" />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent style={{ width: "min(95vw, 44rem)" }} className="flex flex-col gap-4">
          {open && <PreviewBody id={id} name={name} canEdit={canEdit} folders={folders} />}
        </SheetContent>
      </Sheet>
    </>
  );
}

/** The vendor starters' older block format (lib/email-designer/legacy-preview.ts),
 *  kept inline so this client module never pulls the server renderer in. */
function isLegacyBody(body: unknown): boolean {
  const b = body as { mode?: unknown; blocks?: unknown } | null | undefined;
  if (!b || typeof b !== "object") return false;
  return b.mode !== "designer" && b.mode !== "html" && Array.isArray(b.blocks);
}

function PreviewBody({ id, name, canEdit, folders }: { id: string; name: string; canEdit: boolean; folders: string[] }) {
  const router = useRouter();
  const uid = useId();
  const [t, setT] = useState<Loaded | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [folder, setFolder] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(480);
  const [subject, setSubject] = useState("");

  useEffect(() => {
    let live = true;
    Promise.all([
      fetch(`/api/templates/${id}?body=1`).then((r) => r.json().then((j) => ({ ok: r.ok, j }))),
      fetch("/api/email-designer/preview").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ])
      .then(async ([{ ok, j }, p]) => {
        if (!live) return;
        if (!ok) throw new Error(j?.error ?? "Could not load the template");
        setT(j);
        setFolder(j.folder ?? "");
        if (j.channel === "email" && j.body) {
          const ctx: RenderContext = { variables: p?.variables ?? {}, tenant: p?.tenant ?? undefined };
          // The drawer grows to the email, so the email itself never scrolls.
          const noScroll = (h: string) => h.replace("</head>", "<style>html,body{overflow:hidden!important}</style></head>");
          try {
            if (isLegacyBody(j.body)) {
              // The older block format is drawn by the send's own renderer, on the server.
              const r = await fetch("/api/email-designer/preview", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ body: j.body }),
              });
              const out = r.ok ? await r.json() : null;
              if (!live) return;
              setSubject(j.body.subject ?? "");
              setHtml(out?.html ? noScroll(out.html) : "");
              return;
            }
            setSubject(substituteVariables(j.body.subject ?? "", ctx));
            setHtml(noScroll(renderEmailHtml(j.body, ctx)));
          } catch {
            if (live) setHtml("");
          }
        }
      })
      .catch((e) => live && setErr(e?.message ?? "Could not load the template"));
    return () => {
      live = false;
    };
  }, [id]);

  async function organise(patch: { folder?: string | null; audience?: string | null }) {
    const r = await fetch(`/api/templates/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      notify.error(d?.error ?? "Could not save");
      return;
    }
    setT((prev) => (prev ? { ...prev, ...patch } as Loaded : prev));
    router.refresh();
  }

  const text =
    t?.channel === "whatsapp" ? t.body?.body?.text ?? "" : t?.channel === "sms" ? t.body?.text ?? "" : "";

  return (
    <>
      <div className="pr-10">
        <SheetTitle className="truncate text-base font-semibold">{name}</SheetTitle>
        <SheetDescription className="text-xs text-muted-foreground">
          {t ? (t.channel === "email" ? subject || t.body?.subject || "No subject" : t.channel === "whatsapp" ? "WhatsApp" : "SMS") : " "}
        </SheetDescription>
      </div>

      <div className="flex flex-wrap gap-2">
        {canEdit && (
          <Link href={`/dashboard/templates/${id}/edit`} className={buttonClass("primary", "sm")}>
            <Pencil className="size-3.5" /> Edit
          </Link>
        )}
        {canEdit && t?.channel === "email" && (
          <Link href={`/dashboard/templates/new?from=${id}`} className={buttonClass("secondary", "sm")}>
            <Copy className="size-3.5" /> Duplicate
          </Link>
        )}
        <Link href={`/dashboard/templates/${id}`} className={buttonClass("ghost", "sm")}>
          Details & versions
        </Link>
      </div>

      {canEdit && t && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor={`${uid}-folder`} className="text-xs font-medium">Folder</label>
            <input
              id={`${uid}-folder`}
              list={`${uid}-folders`}
              value={folder}
              maxLength={60}
              onChange={(e) => setFolder(e.target.value)}
              onBlur={() => folder.trim() !== (t.folder ?? "") && organise({ folder: folder.trim() || null })}
              onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
              placeholder="Unfiled"
              className="input-base w-full text-sm"
            />
            <datalist id={`${uid}-folders`}>
              {folders.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${uid}-aud`} className="text-xs font-medium">Written for</label>
            <SelectField
              id={`${uid}-aud`}
              value={t.audience ?? ""}
              onChange={(e) => organise({ audience: e.target.value || null })}
              className="w-full"
            >
              <option value="">Not set</option>
              {TEMPLATE_AUDIENCES.map((a) => (
                <option key={a.value} value={a.value}>{a.label}</option>
              ))}
            </SelectField>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1">
        {err ? (
          <div className="dash-empty">{err}</div>
        ) : !t ? (
          <div className="grid h-64 place-items-center text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
          </div>
        ) : t.channel === "email" ? (
          html ? (
            <iframe
              ref={frame}
              title={`Preview of ${name}`}
              sandbox="allow-same-origin"
              srcDoc={html}
              onLoad={() => {
                const measure = () => {
                  const d = frame.current?.contentDocument;
                  if (d) setHeight(Math.max(320, d.documentElement.scrollHeight, d.body?.scrollHeight ?? 0) + 4);
                };
                measure();
                // Again once images and fonts have settled.
                setTimeout(measure, 400);
              }}
              className="w-full rounded-lg border border-border bg-white"
              style={{ height }}
            />
          ) : (
            <div className="dash-empty">This template uses an older layout — open it to see it.</div>
          )
        ) : (
          <div className="whitespace-pre-wrap rounded-lg bg-secondary/60 p-4 text-sm">{text || "—"}</div>
        )}
      </div>
    </>
  );
}
