"use client";

/**
 * "New template" — the gallery (Zoho-style, 2026-12-19). Every ready-made
 * email as a thumbnail of what it really looks like, with the firm's own logo
 * and colour, plus Blank, Code your own and Copy a template. Picking one opens
 * the full-screen editor straight away; the name, type and language are set
 * there, not in a form first.
 */

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Code2, Copy, FilePlus2, Loader2, Mail, MessageSquare, Search, Smartphone, X } from "lucide-react";
import { STARTER_TEMPLATES, applyStarter, type StarterTemplate } from "@/lib/email-designer/starters";
import { renderEmailHtml, type RenderContext } from "@/lib/email-designer/render";
import type { EmailDesignerBody } from "@/lib/email-designer/types";
import { notify } from "@/components/ui/Toast";
import type { EmailTemplateValues } from "@/components/templates/EmailTemplateEditor";
import type { TemplateCategory } from "@/components/templates/TemplateSettingsPanel";

export type GalleryChannel = "email" | "whatsapp" | "sms";

/** A fresh design: no theme, so the firm's own colour and logo apply. */
export function blankEmailBody(mode: "designer" | "html" = "designer"): EmailDesignerBody {
  return {
    subject: "",
    preheader: "",
    mode,
    blocks: [],
    footer: { includeArn: true, includeAddress: true, includeUnsubscribe: true },
  } as EmailDesignerBody;
}

export function valuesFor(partial: Partial<EmailTemplateValues> & { body: EmailDesignerBody }): EmailTemplateValues {
  return {
    name: "Untitled email",
    category: "transactional",
    locale: "en-IN",
    description: "",
    attachments: [],
    variables: [],
    ...partial,
  };
}

const GROUPS: Array<{ key: string; label: string; match: (s: StarterTemplate) => boolean }> = [
  { key: "transactional", label: "Updates & confirmations", match: (s) => s.audience !== "internal" && s.category === "transactional" },
  { key: "utility", label: "Reminders & service", match: (s) => s.audience !== "internal" && s.category === "utility" },
  { key: "marketing", label: "Newsletters & offers", match: (s) => s.audience !== "internal" && s.category === "marketing" },
  { key: "internal", label: "For your team", match: (s) => s.audience === "internal" },
];

type Filter = "all" | "client" | "internal";

export function TemplateGallery({
  channel,
  onChannel,
  onPick,
}: {
  channel: GalleryChannel;
  onChannel: (c: GalleryChannel) => void;
  onPick: (v: EmailTemplateValues) => void;
}) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [copyOpen, setCopyOpen] = useState(false);

  // The firm's logo, colour and sample client — the same the editor previews with.
  const [ctx, setCtx] = useState<RenderContext | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/email-designer/preview")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => live && setCtx({ variables: j?.variables ?? {}, tenant: j?.tenant ?? undefined, blankUnresolved: true }))
      .catch(() => live && setCtx({ variables: {}, blankUnresolved: true }));
    return () => {
      live = false;
    };
  }, []);

  const needle = q.trim().toLowerCase();
  const starters = useMemo(
    () =>
      STARTER_TEMPLATES.filter(
        (s) =>
          (filter === "all" || (filter === "internal" ? s.audience === "internal" : s.audience !== "internal")) &&
          (!needle || `${s.name} ${s.description}`.toLowerCase().includes(needle))
      ),
    [filter, needle]
  );

  function pickStarter(s: StarterTemplate) {
    const body = applyStarter(s.key);
    if (!body) return;
    onPick(
      valuesFor({
        name: s.name,
        description: s.description,
        category: s.category as TemplateCategory,
        audience: s.audience === "internal" ? "team" : "client",
        body,
      })
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-16">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/dashboard/templates" className="btn-icon" aria-label="Back to templates" title="Back to templates">
          <ArrowLeft className="size-4" />
        </Link>
        <h1 className="page-title mr-auto">New template</h1>
        <div className="dash-seg" role="tablist" aria-label="Channel">
          {(
            [
              { v: "email", label: "Email", Icon: Mail },
              { v: "whatsapp", label: "WhatsApp", Icon: MessageSquare },
              { v: "sms", label: "SMS", Icon: Smartphone },
            ] as const
          ).map(({ v, label, Icon }) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={channel === v}
              aria-pressed={channel === v}
              onClick={() => onChannel(v)}
              className="inline-flex items-center gap-1.5"
            >
              <Icon className="size-3.5" /> {label}
            </button>
          ))}
        </div>
      </div>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StartCard
          icon={<FilePlus2 className="size-5" />}
          title="Blank email"
          text="Your logo, a greeting and a sign-off to build on"
          onClick={() => onPick(valuesFor({ body: blankEmailBody() }))}
        />
        <StartCard
          icon={<Copy className="size-5" />}
          title="Copy a template"
          text="Start from one of your firm's emails"
          onClick={() => setCopyOpen(true)}
        />
        <StartCard
          icon={<Code2 className="size-5" />}
          title="Code your own"
          text="Paste or write the email's HTML"
          onClick={() => onPick(valuesFor({ body: blankEmailBody("html") }))}
        />
      </section>

      {copyOpen && <CopyPicker onClose={() => setCopyOpen(false)} onPick={onPick} />}

      <section className="space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="mr-auto text-base font-semibold">Ready-made emails</h2>
          <div className="dash-seg" aria-label="Who it is for">
            {(
              [
                { v: "all", label: "All" },
                { v: "client", label: "For clients" },
                { v: "internal", label: "For your team" },
              ] as const
            ).map(({ v, label }) => (
              <button key={v} type="button" aria-pressed={filter === v} onClick={() => setFilter(v)}>
                {label}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              aria-label="Search ready-made emails"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search — birthday, SIP, KYC…"
              className="input-base w-full pl-8 text-sm"
            />
          </div>
        </div>

        {starters.length === 0 ? (
          <div className="dash-empty">Nothing matches “{q}”.</div>
        ) : (
          GROUPS.map((g) => {
            const items = starters.filter(g.match);
            if (!items.length) return null;
            return (
              <div key={g.key} className="space-y-2.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {g.label} <span className="font-normal">· {items.length}</span>
                </div>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                  {items.map((s) => (
                    <StarterCard key={s.key} starter={s} ctx={ctx} onPick={() => pickStarter(s)} />
                  ))}
                </div>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}

function StartCard({ icon, title, text, onClick }: { icon: React.ReactNode; title: string; text: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="card-surface flex items-start gap-3 p-4 text-left transition-colors hover:border-primary/50 hover:bg-primary/5"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs text-muted-foreground">{text}</span>
      </span>
    </button>
  );
}

/** One ready-made email: a live, scaled-down render, drawn once it scrolls near. */
function StarterCard({ starter, ctx, onPick }: { starter: StarterTemplate; ctx: RenderContext | null; onPick: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [scale, setScale] = useState(0.3);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "300px" }
    );
    io.observe(el);
    const ro = new ResizeObserver(() => setScale(el.clientWidth / 640));
    ro.observe(el);
    return () => {
      io.disconnect();
      ro.disconnect();
    };
  }, []);

  const html = useMemo(() => {
    if (!near || !ctx) return null;
    try {
      // A thumbnail never scrolls: the card shows the top of the email.
      return renderEmailHtml(starter.body, ctx).replace("</head>", "<style>html,body{overflow:hidden!important}</style></head>");
    } catch {
      return "";
    }
  }, [near, ctx, starter.body]);

  return (
    <button type="button" onClick={onPick} className="group min-w-0 text-left">
      <div
        ref={box}
        className="relative aspect-[4/5] overflow-hidden rounded-lg border border-border bg-secondary/40 transition-shadow group-hover:border-primary/50 group-hover:shadow-md"
      >
        {html ? (
          <iframe
            title=""
            aria-hidden
            tabIndex={-1}
            sandbox=""
            srcDoc={html}
            className="pointer-events-none absolute left-0 top-0 origin-top-left border-0 bg-white"
            style={{ width: 640, height: 800, transform: `scale(${scale})` }}
          />
        ) : (
          <div className="grid h-full place-items-center text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
          </div>
        )}
        <span className="absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-foreground/60 to-transparent pb-3 pt-8 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
          <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-foreground shadow">Use this</span>
        </span>
      </div>
      <div className="mt-2 truncate text-sm font-medium" title={starter.name}>{starter.name}</div>
      <div className="line-clamp-2 text-xs text-muted-foreground">{starter.description}</div>
    </button>
  );
}

/** The firm's own email templates, to start a new one from a copy. */
function CopyPicker({ onClose, onPick }: { onClose: () => void; onPick: (v: EmailTemplateValues) => void }) {
  const [rows, setRows] = useState<Array<{ id: string; name: string; category: string; status: string; updatedAt: string }> | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/templates")
      .then((r) => r.json())
      .then((j) => setRows((j?.templates ?? []).filter((t: any) => t.channel === "email" && t.status !== "archived")))
      .catch(() => setRows([]));
  }, []);

  async function copy(id: string) {
    setBusy(id);
    try {
      const r = await fetch(`/api/templates/${id}?body=1`);
      const t = await r.json();
      if (!r.ok || !t?.body) throw new Error(t?.error ?? "Could not open that template");
      // The vendor starters' older block format cannot be redesigned here.
      if (t.body.mode !== "designer" && t.body.mode !== "html" && Array.isArray(t.body.blocks)) {
        throw new Error("That one uses an older layout, so it can't be copied here. Start from a ready-made email instead.");
      }
      onPick(
        valuesFor({
          name: `Copy of ${t.name}`,
          description: t.description ?? "",
          category: t.category,
          locale: t.locale ?? "en-IN",
          attachments: t.attachments ?? [],
          variables: t.variables ?? [],
          body: t.body,
          folder: t.folder ?? "",
          audience: t.audience ?? null,
        })
      );
    } catch (e: any) {
      notify.error(e?.message ?? "Could not open that template");
      setBusy(null);
    }
  }

  const needle = q.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => !needle || r.name.toLowerCase().includes(needle));

  return (
    <section className="card-surface space-y-3 p-4">
      <div className="flex items-center gap-2">
        <h2 className="mr-auto text-sm font-semibold">Copy one of your templates</h2>
        <button type="button" onClick={onClose} className="btn-icon" aria-label="Close">
          <X className="size-4" />
        </button>
      </div>
      <input
        aria-label="Search your templates"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search by name"
        className="input-base w-full text-sm"
        autoFocus
      />
      {rows === null ? (
        <div className="grid h-24 place-items-center text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
        </div>
      ) : shown.length === 0 ? (
        <div className="dash-empty">{rows.length ? "No template by that name." : "Your firm has no email templates yet."}</div>
      ) : (
        <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border">
          {shown.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => copy(r.id)}
                disabled={!!busy}
                className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-secondary/60 disabled:opacity-60"
              >
                <Mail className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-sm">{r.name}</span>
                {busy === r.id ? <Loader2 className="size-4 animate-spin" /> : <span className="text-xs text-muted-foreground">Copy</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
