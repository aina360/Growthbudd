"use client";

/**
 * The email template editor — full screen, edited on the email itself, the
 * way Zoho CRM's template editor works (2026-12-19, the firm's request).
 *
 *   Top bar     back · name · status · undo / redo · desktop / mobile ·
 *               preview · compliance · send test · save / submit (the host's)
 *   Envelope    subject and preview text, each with Insert field
 *   Canvas      the real email (EditorCanvas): click a block, type into it
 *   Panel       Content (blocks to click or drag in) · Style (brand, logo,
 *               fonts, the SEBI footer) · Fields · Settings (the host's) —
 *               and, while a block is selected, that block's settings
 *
 * The stored body is unchanged (EmailDesignerBody), so every existing template
 * opens as it was. "Code your own HTML" is the body's html mode. A body in the
 * older vendor block format can be previewed and its settings changed, not
 * redesigned.
 *
 * Controlled: the host owns the body. Undo / redo live here.
 */

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { v4 as uuid } from "uuid";
import {
  ArrowLeft,
  ArrowUpDown,
  CheckCircle2,
  Code,
  Columns3,
  Copy,
  Eye,
  EyeOff,
  Heading as HeadingIcon,
  Image as ImageIcon,
  Images,
  Loader2,
  Minus,
  Monitor,
  MousePointerClick,
  PenLine,
  Quote,
  Redo2,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Table as TableIcon,
  Trash2,
  Type as TypeIcon,
  Undo2,
  UploadCloud,
  Variable,
  Video,
  X,
  ChevronDown,
} from "lucide-react";
import type { EmailDesignerBody, EmailBlock, EmailTheme } from "@/lib/email-designer/types";
import { mergeFieldsByCategory, MERGE_FIELDS, FIRM_INTRO_CATEGORY, type MergeField } from "@/lib/email-designer/merge-fields";
import { contextFor, renderEmailHtml, substituteVariables, youtubeThumbnail, type RenderContext } from "@/lib/email-designer/render";
import { Button } from "@/components/ui/Button";
import { FileDrop } from "@/components/ui/FileDrop";
import { notify } from "@/components/ui/Toast";
import { EditorCanvas, endCanvasDrag, startCanvasDrag, type CanvasHandle } from "./EditorCanvas";
import { PREVIEW_CSS, setAtPath } from "./canvas-dom";

type Mode = "designer" | "html";
type PanelTab = "content" | "style" | "fields" | "settings" | "block";

/** The vendor starters' older block format (see legacy-preview.ts) — kept
 *  inline so this client module never pulls the server renderer in. */
function isLegacyBody(body: unknown): boolean {
  const b = body as { mode?: unknown; blocks?: unknown } | null | undefined;
  if (!b || typeof b !== "object") return false;
  return b.mode !== "designer" && b.mode !== "html" && Array.isArray(b.blocks);
}

/**
 * The fields the firm added itself at Settings → Email introduction
 * ({{firm.awards}} …). Loaded once per page; the picker lists them under
 * "Firm introduction" beside the standard ones.
 */
let firmFieldsCache: MergeField[] | null = null;
function useFirmFields(): MergeField[] {
  const [fields, setFields] = useState<MergeField[]>(firmFieldsCache ?? []);
  useEffect(() => {
    if (firmFieldsCache) return;
    let live = true;
    fetch("/api/settings/firm-intro")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const list: MergeField[] = ((j?.customFields ?? []) as Array<{ token: string; label: string; example: string }>).map((c) => ({
          ...c,
          category: FIRM_INTRO_CATEGORY,
        }));
        firmFieldsCache = list;
        if (live) setFields(list);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return fields;
}

/** "Show this block only when … has a value" — the block's `showIf`. */
function ShowIfSelect({ value, onChange }: { value: string | undefined; onChange: (v: string | undefined) => void }) {
  const uid = useId();
  const cats = mergeFieldsByCategory(useFirmFields());
  const known = Object.values(cats).some((fs) => fs.some((f) => f.token === value));
  return (
    <div className="pt-3 border-t border-border">
      <label htmlFor={`${uid}-showif`} className="text-xs font-medium text-muted-foreground block mb-1">Show this block</label>
      <select
        id={`${uid}-showif`}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || undefined)}
        className="input-base text-sm w-full"
      >
        <option value="">Always</option>
        {value && !known && <option value={value}>Only when {value} has a value</option>}
        {Object.entries(cats).map(([cat, fields]) => (
          <optgroup key={cat} label={cat}>
            {fields.map((f) => (
              <option key={f.token} value={f.token}>Only when {f.label} has a value</option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

/** Friendly name for a block — on the canvas outline and the panel header. */
function blockTypeLabel(b: any): string {
  switch (b.type) {
    case "logo": return "Logo";
    case "signature": return "Sign-off";
    case "hero": return "Hero";
    case "heading": return "Heading";
    case "text": return "Text";
    case "button": return "Button";
    case "image": return "Image";
    case "image_row": return "Image row";
    case "data_table": return "Table";
    case "divider": return "Divider";
    case "spacer": return "Spacer";
    case "quote": return "Quote";
    case "social": return "Social links";
    case "html": return "Custom HTML";
    case "columns": return `${(b.columns ?? []).length || 2} columns`;
    case "video": return "Video";
    default: return String(b.type).replace(/_/g, " ");
  }
}

export interface DesignerCompliance {
  score: number;
  blocked: boolean;
  findings: { severity: string; message: string }[];
}

export interface EmailDesignerProps {
  value: EmailDesignerBody;
  onChange: (next: EmailDesignerBody) => void;
  tenant?: { displayName?: string | null; arn?: string | null; logoUrl?: string | null; brandColor?: string | null };
  /** Top bar, left: the template's name (usually an input) and status. */
  title?: ReactNode;
  /** Top bar, right: Save / Submit. */
  actions?: ReactNode;
  /** The back arrow: a link, or a handler. */
  backHref?: string;
  onBack?: () => void;
  /** One slim line under the top bar. */
  notice?: ReactNode;
  /** The Settings tab — message type, language, attachments … */
  settings?: ReactNode;
  compliance?: DesignerCompliance;
}

export function EmailDesigner({
  value,
  onChange,
  tenant,
  title,
  actions,
  backHref,
  onBack,
  notice,
  settings,
  compliance,
}: EmailDesignerProps) {
  const uid = useId();
  const firmFields = useFirmFields();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<PanelTab>("content");
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [preview, setPreview] = useState(false);
  const [testing, setTesting] = useState(false);
  const canvasRef = useRef<CanvasHandle>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const preheaderRef = useRef<HTMLInputElement>(null);
  const lastInput = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const lastTarget = useRef<"canvas" | "input" | null>(null);

  const mode = (value.mode ?? "designer") as Mode;
  const legacy = isLegacyBody(value);
  const theme: EmailTheme = useMemo(
    () =>
      (value.theme ?? {
        brandColor: tenant?.brandColor ?? "#0ea5e9",
        accentColor: "#0e2557",
        pageBackground: "#f5f7fb",
        cardBackground: "#ffffff",
        textColor: "#111827",
        mutedColor: "#6b7280",
        fontFamily: "sans",
        baseFontSize: 15,
        containerWidth: 600,
        cornerRadius: 12,
        logoHeight: 56,
        logoAlign: "center",
        logoUrl: tenant?.logoUrl ?? undefined,
      }) as EmailTheme,
    [value.theme, tenant]
  );

  // The page behind must not scroll under the editor.
  useEffect(() => {
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = prev;
    };
  }, []);

  // A new design starts with a sensible email rather than an empty card.
  useEffect(() => {
    if (!legacy && mode === "designer" && (!value.blocks || value.blocks.length === 0)) {
      onChange({
        ...value,
        blocks: [
          mkBlock("logo", {}),
          mkBlock("heading", { text: "Dear {{investor.first_name}},", level: "h2" }),
          mkBlock("text", { html: "Type your message here." }),
          mkBlock("button", { label: "Get in touch", url: "{{tenant.websiteUrl}}" }),
          mkBlock("signature", {}),
        ],
        theme,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- render context: the firm's branding + sample values ------------------
  const [loadedCtx, setCtx] = useState<RenderContext>(() => ({
    variables: {},
    tenant: tenant ? { displayName: tenant.displayName, arn: tenant.arn, logoUrl: tenant.logoUrl, brandColor: tenant.brandColor } : undefined,
  }));
  useEffect(() => {
    let live = true;
    fetch("/api/email-designer/preview")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (live && j && !j.error) setCtx({ variables: j.variables ?? {}, tenant: j.tenant ?? undefined });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const about = value.footer?.about;
  const ctx = useMemo(() => contextFor({ footer: { about } as EmailDesignerBody["footer"] }, loadedCtx), [loadedCtx, about]);

  const chipLabels = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of [...MERGE_FIELDS, ...firmFields]) m.set(f.token, f.label);
    return m;
  }, [firmFields]);
  const chipLabel = useCallback((t: string) => chipLabels.get(t) ?? t, [chipLabels]);

  // ---- history --------------------------------------------------------------
  const latest = useRef(value);
  latest.current = value;
  const hist = useRef({ past: [] as EmailDesignerBody[], future: [] as EmailDesignerBody[], key: "", at: 0 });
  const [, bump] = useState(0);

  const commit = useCallback(
    (next: EmailDesignerBody, key = "") => {
      const h = hist.current;
      const now = Date.now();
      // Typing into one field is one undo step, not one per letter.
      if (!(key && key === h.key && now - h.at < 1200)) {
        h.past.push(latest.current);
        if (h.past.length > 80) h.past.shift();
      }
      h.future = [];
      h.key = key;
      h.at = now;
      latest.current = next;
      onChange(next);
    },
    [onChange]
  );
  const undo = useCallback(() => {
    const h = hist.current;
    if (!h.past.length) return;
    canvasRef.current?.blur();
    h.future.push(latest.current);
    const prev = h.past.pop()!;
    h.key = "";
    latest.current = prev;
    onChange(prev);
    bump((x) => x + 1);
  }, [onChange]);
  const redo = useCallback(() => {
    const h = hist.current;
    if (!h.future.length) return;
    canvasRef.current?.blur();
    h.past.push(latest.current);
    const next = h.future.pop()!;
    h.key = "";
    latest.current = next;
    onChange(next);
    bump((x) => x + 1);
  }, [onChange]);

  const update = (patch: Partial<EmailDesignerBody>, key = "") => commit({ ...latest.current, ...patch }, key);
  const updateTheme = (patch: Partial<EmailTheme>) =>
    commit({ ...latest.current, theme: { ...theme, ...patch } }, `theme:${Object.keys(patch).join(",")}`);

  // ---- blocks ---------------------------------------------------------------
  const blocks = value.blocks ?? [];
  const cur = () => latest.current.blocks ?? [];
  const setBlocks = (next: EmailBlock[], key = "") => commit({ ...latest.current, blocks: next }, key);

  function select(id: string | null) {
    setSelectedId(id);
    setTab(id ? "block" : "content");
  }
  /** Add a block: before `beforeId`; with none given, below the selected block
   *  (or above the sign-off, so a new paragraph never lands under the name). */
  function insertBlock(type: string, beforeId?: string | null) {
    const list = cur();
    const b = mkBlock(type);
    let at: number;
    if (beforeId === undefined) {
      const sel = selectedId ? list.findIndex((x) => x.id === selectedId) : -1;
      if (sel >= 0 && list[sel].type !== "logo") at = sel + 1;
      else {
        const sig = list.findIndex((x) => x.type === "signature");
        at = sig >= 0 ? sig : list.length;
      }
    } else if (beforeId === null) at = list.length;
    else {
      const i = list.findIndex((x) => x.id === beforeId);
      at = i >= 0 ? i : list.length;
    }
    const next = [...list];
    next.splice(at, 0, b);
    setBlocks(next);
    select(b.id);
  }
  function moveBlock(id: string, beforeId: string | null) {
    if (id === beforeId) return;
    const list = [...cur()];
    const from = list.findIndex((b) => b.id === id);
    if (from < 0) return;
    const [m] = list.splice(from, 1);
    const at = beforeId ? list.findIndex((b) => b.id === beforeId) : list.length;
    list.splice(at < 0 ? list.length : at, 0, m);
    setBlocks(list);
  }
  function stepBlock(id: string, dir: -1 | 1) {
    const list = [...cur()];
    const i = list.findIndex((b) => b.id === id);
    if (i < 0) return;
    let j = i + dir;
    while (j >= 0 && j < list.length && list[j].type === "logo") j += dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    setBlocks(list);
  }
  function duplicateBlock(id: string) {
    const list = [...cur()];
    const i = list.findIndex((b) => b.id === id);
    if (i < 0) return;
    const copy = { ...JSON.parse(JSON.stringify(list[i])), id: uuid() } as EmailBlock;
    list.splice(i + 1, 0, copy);
    setBlocks(list);
    select(copy.id);
  }
  function removeBlock(id: string) {
    setBlocks(cur().filter((b) => b.id !== id));
    if (selectedId === id) select(null);
  }
  function updateBlock(id: string, patch: Record<string, unknown>) {
    setBlocks(
      cur().map((b) => (b.id === id ? ({ ...b, ...patch } as EmailBlock) : b)),
      `b:${id}:${Object.keys(patch).join(",")}`
    );
  }
  function onField(id: string, path: string, val: string) {
    setBlocks(
      cur().map((b) => (b.id === id ? (setAtPath(b as any, path, val) as EmailBlock) : b)),
      `f:${id}:${path}`
    );
  }

  /** Footer or masthead clicked: open Style at that section. */
  function openStyle(section: "footer" | "logo") {
    setSelectedId(null);
    setTab("style");
    requestAnimationFrame(() =>
      document.getElementById(`eb-style-${section}`)?.scrollIntoView({ block: "start", behavior: "smooth" })
    );
  }

  // ---- keyboard ---------------------------------------------------------------
  const onHotkey = useCallback(
    (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && k === "y") {
        e.preventDefault();
        redo();
      } else if (e.key === "Escape") {
        setSelectedId(null);
        setTab((t) => (t === "block" ? "content" : t));
      }
    },
    [undo, redo]
  );
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input,textarea,select,[contenteditable='true']")) return;
      if (document.querySelector("[role=dialog],[role=alertdialog]")) return;
      onHotkey(e);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onHotkey]);

  // ---- merge fields -------------------------------------------------------------
  function spliceInto(el: HTMLInputElement | HTMLTextAreaElement, token: string) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const next = el.value.slice(0, start) + token + el.value.slice(end);
    const proto = el.tagName === "INPUT" ? window.HTMLInputElement.prototype : window.HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, next);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.focus();
    try {
      el.setSelectionRange(start + token.length, start + token.length);
    } catch {
      /* noop */
    }
  }
  /** The Fields tab: into the canvas caret, else the last box typed in, else the subject. */
  function insertMergeField(f: MergeField) {
    const token = `{{${f.token}}}`;
    if (lastTarget.current === "canvas" && canvasRef.current?.insertToken(f.token, f.label)) return;
    const el = lastInput.current;
    if (el && document.contains(el)) return spliceInto(el, token);
    update({ subject: `${latest.current.subject ?? ""}${token}` });
  }

  async function sendTest() {
    setTesting(true);
    try {
      const res = await fetch("/api/email-designer/test-send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: latest.current }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) notify.error(j.error ?? "The test email could not be sent.");
      else notify.success(`Test email sent to ${j.sentTo}`);
    } catch (e: any) {
      notify.error(e?.message ?? "The test email could not be sent.");
    } finally {
      setTesting(false);
    }
  }

  const selected = selectedId ? blocks.find((b) => b.id === selectedId) ?? null : null;
  useEffect(() => {
    if (selectedId && !selected) select(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, selected]);

  const firm = ctx.tenant?.displayName || ctx.tenant?.legalName || tenant?.displayName || "";
  const subjectShown = substituteVariables(value.subject ?? "", ctx);
  const preheaderShown = substituteVariables(value.preheader ?? "", ctx);
  const canDesign = !legacy && mode === "designer";
  const tabs: { id: PanelTab; label: string }[] = [
    ...(canDesign ? ([{ id: "content", label: "Content" }, { id: "style", label: "Style" }] as const) : []),
    ...(!legacy ? ([{ id: "fields", label: "Fields" }] as const) : []),
    { id: "settings", label: "Settings" },
  ];
  const activeTab: PanelTab = tab === "block" && selected ? "block" : tabs.some((t) => t.id === tab) ? tab : tabs[0].id;
  const h = hist.current;

  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col bg-background"
      onFocusCapture={(e) => {
        const t = e.target as HTMLElement;
        if (t.tagName === "INPUT" || t.tagName === "TEXTAREA") {
          lastInput.current = t as HTMLInputElement;
          lastTarget.current = "input";
        }
      }}
    >
      {/* ======================== top bar ======================== */}
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-card px-3">
        {onBack ? (
          <button type="button" onClick={onBack} className="btn-icon" aria-label="Back" title="Back">
            <ArrowLeft className="size-4" />
          </button>
        ) : (
          <Link href={backHref ?? "/dashboard/templates"} className="btn-icon" aria-label="Back to templates" title="Back to templates">
            <ArrowLeft className="size-4" />
          </Link>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-2">{title}</div>

        {canDesign && (
          <div className="hidden items-center gap-1 md:flex">
            <button type="button" className="btn-icon" onClick={undo} disabled={!h.past.length} aria-label="Undo" title="Undo (Ctrl+Z)">
              <Undo2 className="size-4" />
            </button>
            <button type="button" className="btn-icon" onClick={redo} disabled={!h.future.length} aria-label="Redo" title="Redo (Ctrl+Y)">
              <Redo2 className="size-4" />
            </button>
            <span className="mx-1 h-5 w-px bg-border" />
            <div className="inline-flex rounded-lg border border-border p-0.5" role="group" aria-label="Screen size">
              <SegButton active={device === "desktop"} onClick={() => setDevice("desktop")} label="Desktop">
                <Monitor className="size-4" />
              </SegButton>
              <SegButton active={device === "mobile"} onClick={() => setDevice("mobile")} label="Mobile">
                <Smartphone className="size-4" />
              </SegButton>
            </div>
            <Button
              size="sm"
              variant={preview ? "primary" : "ghost"}
              onClick={() => {
                canvasRef.current?.blur();
                setPreview((p) => !p);
              }}
              icon={preview ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            >
              {preview ? "Back to editing" : "Preview"}
            </Button>
          </div>
        )}
        {compliance && <ComplianceChip c={compliance} />}
        {!legacy && (
          <Button size="sm" variant="secondary" onClick={sendTest} loading={testing} icon={<Send className="size-4" />}>
            <span className="hidden lg:inline">Send test</span>
          </Button>
        )}
        {actions}
      </header>
      {notice && (
        <div className="shrink-0 border-b border-border bg-secondary/60 px-4 py-1.5 text-xs text-muted-foreground">{notice}</div>
      )}

      {/* ======================== envelope ======================== */}
      {!legacy && (
        <div className="grid shrink-0 gap-x-6 gap-y-2 border-b border-border bg-card px-4 py-2.5 lg:grid-cols-2">
          <EnvelopeRow
            id={`${uid}-subject`}
            label="Subject"
            inputRef={subjectRef}
            value={value.subject ?? ""}
            placeholder="What the client sees in the inbox"
            onChange={(v) => update({ subject: v }, "subject")}
            onField={(f) => subjectRef.current && spliceInto(subjectRef.current, `{{${f.token}}}`)}
          />
          <EnvelopeRow
            id={`${uid}-preheader`}
            label="Preview text"
            inputRef={preheaderRef}
            value={value.preheader ?? ""}
            placeholder="The line shown after the subject"
            onChange={(v) => update({ preheader: v }, "preheader")}
            onField={(f) => preheaderRef.current && spliceInto(preheaderRef.current, `{{${f.token}}}`)}
          />
        </div>
      )}

      {/* ======================== canvas + panel ======================== */}
      <div className="flex min-h-0 flex-1">
        <main
          className="min-w-0 flex-1 overflow-y-auto"
          style={{ background: canDesign ? theme.pageBackground : undefined }}
          onMouseDown={(e) => {
            // A click on the grey around the email clears the selection.
            if (e.target === e.currentTarget) select(null);
          }}
        >
          {legacy ? (
            <LegacyPreview body={value} />
          ) : mode === "html" ? (
            <HtmlMode value={value} ctx={ctx} onChange={(html) => update({ html }, "html")} />
          ) : (
            <div
              className="px-4 pb-16 pt-6"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) select(null);
              }}
            >
              {preview && (
                <div className="mx-auto mb-4 rounded-xl border border-border bg-card px-5 py-3.5 shadow-sm" style={{ maxWidth: device === "mobile" ? 390 : 640 }}>
                  <div className="text-xs text-muted-foreground">{firm ? `From ${firm}` : "From your firm"}</div>
                  <div className={`mt-0.5 text-base font-semibold ${subjectShown.trim() ? "" : "italic text-muted-foreground"}`}>
                    {subjectShown.trim() || "No subject yet"}
                  </div>
                  {preheaderShown.trim() && <div className="mt-0.5 text-sm text-muted-foreground">{preheaderShown}</div>}
                </div>
              )}
              <EditorCanvas
                ref={canvasRef}
                body={value}
                ctx={ctx}
                chipLabel={chipLabel}
                device={device}
                preview={preview}
                selectedId={selectedId}
                labelOf={(b) => blockTypeLabel(b)}
                onSelect={(id, area) => {
                  if (area === "footer") openStyle("footer");
                  else if (area === "masthead") openStyle("logo");
                  else select(id);
                }}
                onField={onField}
                onInsert={(type, beforeId) => insertBlock(type, beforeId)}
                onMove={moveBlock}
                onStep={stepBlock}
                onDuplicate={duplicateBlock}
                onRemove={removeBlock}
                onHotkey={onHotkey}
                onCanvasFocus={() => {
                  lastTarget.current = "canvas";
                }}
                renderInsertMenu={(onPick, onClose) => <InsertMenu onPick={onPick} onClose={onClose} />}
                renderFieldMenu={(onPick) => <FieldMenu onPick={(f) => onPick(f.token, f.label)} />}
              />
            </div>
          )}
        </main>

        <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-card xl:w-96">
          <div className="flex shrink-0 items-center gap-1 border-b border-border px-2" role="tablist" aria-label="Editor panel">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={activeTab === t.id}
                onClick={() => setTab(t.id)}
                className={`-mb-px border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                  activeTab === t.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {activeTab === "block" && selected && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    {(() => {
                      const Icon = PALETTE.find((p) => p.type === selected.type)?.icon ?? TypeIcon;
                      return <Icon className="size-4 text-primary" />;
                    })()}
                    {blockTypeLabel(selected)}
                  </div>
                  <button type="button" className="btn-icon" onClick={() => select(null)} aria-label="Close block settings" title="Close">
                    <X className="size-4" />
                  </button>
                </div>
                <BlockEditor block={selected} onChange={(patch) => updateBlock(selected.id, patch)} />
                {selected.type !== "logo" && (
                  <ShowIfSelect value={selected.showIf} onChange={(v) => updateBlock(selected.id, { showIf: v })} />
                )}
                {selected.type !== "logo" && (
                  <div className="flex gap-2 border-t border-border pt-3">
                    <Button size="sm" variant="secondary" icon={<Copy className="size-4" />} onClick={() => duplicateBlock(selected.id)}>
                      Duplicate
                    </Button>
                    <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" icon={<Trash2 className="size-4" />} onClick={() => removeBlock(selected.id)}>
                      Delete
                    </Button>
                  </div>
                )}
              </div>
            )}
            {activeTab === "content" && <ContentTiles onAdd={(t) => insertBlock(t)} />}
            {activeTab === "style" && (
              <ThemePanel theme={theme} onChange={updateTheme} footer={value.footer ?? {}} onFooterChange={(f) => update({ footer: f }, "footer")} />
            )}
            {activeTab === "fields" && <MergeFieldPicker onPick={insertMergeField} />}
            {activeTab === "settings" && (
              <div className="space-y-5">
                {!legacy && (
                  <div>
                    <div className="mb-1.5 text-xs font-medium text-muted-foreground">Build with</div>
                    <div className="inline-flex rounded-lg border border-border p-0.5" role="group" aria-label="Build with">
                      <SegButton
                        active={mode === "designer"}
                        onClick={() => {
                          select(null);
                          update({ mode: "designer" });
                        }}
                        label="Visual editor"
                        text
                      />
                      <SegButton
                        active={mode === "html"}
                        onClick={() => {
                          select(null);
                          update({ mode: "html", html: latest.current.html?.trim() ? latest.current.html : DEFAULT_HTML_TEMPLATE });
                        }}
                        label="HTML code"
                        text
                      />
                    </div>
                  </div>
                )}
                {settings}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

// =============================================================================
// Shell pieces
// =============================================================================

function SegButton({
  active,
  onClick,
  label,
  text,
  children,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  text?: boolean;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={text ? undefined : label}
      title={text ? undefined : label}
      className={`inline-flex h-7 items-center justify-center rounded-md text-xs font-medium transition-colors ${text ? "px-3" : "w-8"} ${
        active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-secondary hover:text-foreground"
      }`}
    >
      {text ? label : children}
    </button>
  );
}

function EnvelopeRow({
  id,
  label,
  value,
  placeholder,
  onChange,
  onField,
  inputRef,
}: {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  onChange: (v: string) => void;
  onField: (f: MergeField) => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <label htmlFor={id} className="w-24 shrink-0 text-sm font-medium text-muted-foreground">
        {label}
      </label>
      <input
        id={id}
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="input-base min-w-0 flex-1 text-sm"
      />
      <FieldMenu onPick={onField} />
    </div>
  );
}

function ComplianceChip({ c }: { c: DesignerCompliance }) {
  const [open, setOpen] = useState(false);
  const tone = c.blocked
    ? "bg-destructive/10 text-destructive"
    : c.score >= 90
      ? "bg-success/10 text-success"
      : "bg-warning/15 text-warning-foreground";
  const Icon = c.blocked ? ShieldAlert : ShieldCheck;
  const fix = c.findings.filter((f) => f.severity === "block").length;
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold ${tone}`}
        aria-expanded={open}
        title="Compliance check"
      >
        <Icon className="size-4" />
        {c.blocked ? `${fix} to fix` : c.score >= 90 ? "Compliant" : "Check"}
        <span className="tabular-nums opacity-70">{c.score}</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-10 z-40 w-80 rounded-xl border border-border bg-card p-3 shadow-xl">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <Icon className="size-4" />
              {c.blocked ? "Fix these before it can be sent" : "Compliance check passed"}
            </div>
            {c.findings.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <CheckCircle2 className="size-4 text-success" /> Nothing to change.
              </div>
            ) : (
              <ul className="space-y-1.5 text-xs">
                {c.findings.map((f, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <span
                      className={`mt-1 size-2 shrink-0 rounded-full ${
                        f.severity === "block" ? "bg-destructive" : f.severity === "warn" ? "bg-warning" : "bg-info"
                      }`}
                    />
                    <span>{f.message}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** The "+" below a selected block: pick what to add. */
function InsertMenu({ onPick, onClose }: { onPick: (type: string) => void; onClose: () => void }) {
  return (
    <>
      <div className="fixed inset-0 z-10" onClick={onClose} />
      <div className="relative z-20 grid w-72 grid-cols-3 gap-1 rounded-xl border border-border bg-card p-2 shadow-xl">
        {PALETTE.map((p) => (
          <button
            key={p.type}
            type="button"
            onClick={() => onPick(p.type)}
            className="flex flex-col items-center gap-1 rounded-lg px-1.5 py-2 text-xs hover:bg-secondary"
          >
            <p.icon className="size-4 text-primary" />
            {p.label}
          </button>
        ))}
      </div>
    </>
  );
}

/** Content tab: blocks to click in (below the selected block) or drag onto the email. */
function ContentTiles({ onAdd }: { onAdd: (type: string) => void }) {
  const groups: { title: string; types: string[] }[] = [
    { title: "Basic", types: ["text", "heading", "image", "button", "divider", "spacer"] },
    { title: "Layout", types: ["columns", "image_row", "hero"] },
    { title: "More", types: ["video", "data_table", "quote", "social", "signature", "html"] },
  ];
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <div key={g.title}>
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{g.title}</div>
          <div className="grid grid-cols-3 gap-2">
            {g.types.map((t) => {
              const p = PALETTE.find((x) => x.type === t);
              if (!p) return null;
              return (
                <button
                  key={t}
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    startCanvasDrag({ kind: "new", type: t });
                    e.dataTransfer.effectAllowed = "copy";
                    e.dataTransfer.setData("text/plain", t);
                  }}
                  onDragEnd={endCanvasDrag}
                  onClick={() => onAdd(t)}
                  className="flex cursor-grab flex-col items-center gap-1.5 rounded-lg border border-border bg-card px-1.5 py-3 text-xs font-medium transition-colors hover:border-primary/50 hover:bg-primary/5 active:cursor-grabbing"
                >
                  <p.icon className="size-5 text-primary" />
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** "Code your own": the HTML beside its live preview. */
function HtmlMode({ value, ctx, onChange }: { value: EmailDesignerBody; ctx: RenderContext; onChange: (v: string) => void }) {
  const uid = useId();
  const html = useMemo(() => {
    const out = renderEmailHtml(value, { ...ctx, unsubscribeUrl: "#preview" });
    return out.replace(/<\/head>/i, `<style>${PREVIEW_CSS.replace("body{overflow:hidden;}", "")}</style></head>`);
  }, [value, ctx]);
  return (
    <div className="grid h-full min-h-0 lg:grid-cols-2">
      <div className="flex min-h-0 flex-col border-r border-border bg-card">
        <label htmlFor={`${uid}-html`} className="flex items-center gap-2 border-b border-border px-4 py-2 text-xs font-medium text-muted-foreground">
          <Code className="size-4 text-primary" /> HTML
        </label>
        <textarea
          id={`${uid}-html`}
          value={value.html ?? ""}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
          className="min-h-0 flex-1 resize-none bg-card p-4 font-mono text-xs leading-relaxed outline-none"
        />
      </div>
      <iframe title="HTML preview" sandbox="" srcDoc={html} className="h-full min-h-96 w-full bg-white" style={{ border: 0 }} />
    </div>
  );
}

/** A body in the older vendor format: drawn by the server, as it sends. */
function LegacyPreview({ body }: { body: EmailDesignerBody }) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/email-designer/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body }),
    })
      .then((r) => (r.ok ? r.json() : { html: "" }))
      .then((j) => live && setHtml(j.html ?? ""))
      .catch(() => live && setHtml(""));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <div className="mb-3 rounded-lg border border-border bg-card px-4 py-2.5 text-sm text-muted-foreground">
        This template uses an older layout, so it can be previewed here but not redesigned.
      </div>
      {html === null ? (
        <div className="grid h-64 place-items-center text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : (
        <iframe title="Email preview" sandbox="" srcDoc={html} className="h-screen w-full rounded-lg bg-white" style={{ border: 0 }} />
      )}
    </div>
  );
}

// =============================================================================
// SIDEBAR — palette, theme, merge fields
// =============================================================================

/** Every block an author can add. The logo is the masthead, set in Style. */
const PALETTE: Array<{ type: string; label: string; icon: any }> = [
  { type: "text", label: "Text", icon: TypeIcon },
  { type: "heading", label: "Heading", icon: HeadingIcon },
  { type: "image", label: "Image", icon: ImageIcon },
  { type: "button", label: "Button", icon: MousePointerClick },
  { type: "divider", label: "Divider", icon: Minus },
  { type: "spacer", label: "Spacer", icon: ArrowUpDown },
  { type: "columns", label: "Columns", icon: Columns3 },
  { type: "image_row", label: "Image row", icon: Images },
  { type: "hero", label: "Hero", icon: Sparkles },
  { type: "video", label: "Video", icon: Video },
  { type: "data_table", label: "Table", icon: TableIcon },
  { type: "quote", label: "Quote", icon: Quote },
  { type: "social", label: "Social", icon: Share2 },
  { type: "signature", label: "Sign-off", icon: PenLine },
  { type: "html", label: "HTML", icon: Code },
];

function ThemePanel({
  theme,
  onChange,
  footer,
  onFooterChange,
}: {
  theme: EmailTheme;
  onChange: (patch: Partial<EmailTheme>) => void;
  footer: any;
  onFooterChange: (f: any) => void;
}) {
  const uid = useId();
  return (
    <div className="space-y-3 text-xs">
      <Section title="Brand colors">
        <ColorRow label="Primary" value={theme.brandColor} onChange={(v) => onChange({ brandColor: v })} />
        <ColorRow label="Accent (headings)" value={theme.accentColor} onChange={(v) => onChange({ accentColor: v })} />
        <ColorRow label="Page background" value={theme.pageBackground} onChange={(v) => onChange({ pageBackground: v })} />
        <ColorRow label="Card background" value={theme.cardBackground} onChange={(v) => onChange({ cardBackground: v })} />
      </Section>

      <Section title="Logo" id="eb-style-logo">
        <ImageUploadInput value={theme.logoUrl ?? ""} onChange={(v) => onChange({ logoUrl: v })} placeholder="https://…/logo.png" />
        <div className="grid grid-cols-2 gap-2 mt-1">
          <div>
            <label htmlFor={`${uid}-logo-height`} className="text-2xs text-muted-foreground">Logo height</label>
            <input id={`${uid}-logo-height`}
              type="number"
              min={20}
              max={120}
              value={theme.logoHeight ?? 56}
              onChange={(e) => onChange({ logoHeight: Number(e.target.value) })}
              className="input-base text-xs w-full"
            />
          </div>
          <div>
            <label htmlFor={`${uid}-logo-align`} className="text-2xs text-muted-foreground">Logo align</label>
            <select id={`${uid}-logo-align`}
              value={theme.logoAlign ?? "center"}
              onChange={(e) => onChange({ logoAlign: e.target.value as any })}
              className="input-base text-xs w-full"
            >
              <option value="left">Left</option>
              <option value="center">Center</option>
              <option value="right">Right</option>
            </select>
          </div>
        </div>
      </Section>

      <Section title="Typography">
        <label htmlFor={`${uid}-font-family`} className="text-2xs text-muted-foreground">Font family</label>
        <select id={`${uid}-font-family`}
          value={theme.fontFamily ?? "sans"}
          onChange={(e) => onChange({ fontFamily: e.target.value as any })}
          className="input-base text-xs w-full"
        >
          <option value="sans">Sans-serif (system)</option>
          <option value="serif">Serif (Georgia)</option>
          <option value="modern">Modern (Inter)</option>
          <option value="rounded">Rounded</option>
        </select>
        <label htmlFor={`${uid}-base-font-size-px`} className="text-2xs text-muted-foreground mt-2 block">Base font size (px)</label>
        <input id={`${uid}-base-font-size-px`}
          type="number"
          min={12}
          max={20}
          value={theme.baseFontSize ?? 15}
          onChange={(e) => onChange({ baseFontSize: Number(e.target.value) })}
          className="input-base text-xs w-full"
        />
      </Section>

      <Section title="Layout">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor={`${uid}-container-width`} className="text-2xs text-muted-foreground">Container width</label>
            <input id={`${uid}-container-width`}
              type="number"
              min={480}
              max={800}
              value={theme.containerWidth ?? 600}
              onChange={(e) => onChange({ containerWidth: Number(e.target.value) })}
              className="input-base text-xs w-full"
            />
          </div>
          <div>
            <label htmlFor={`${uid}-corner-radius`} className="text-2xs text-muted-foreground">Corner radius</label>
            <input id={`${uid}-corner-radius`}
              type="number"
              min={0}
              max={24}
              value={theme.cornerRadius ?? 12}
              onChange={(e) => onChange({ cornerRadius: Number(e.target.value) })}
              className="input-base text-xs w-full"
            />
          </div>
        </div>
      </Section>

      <Section title="Footer (SEBI compliance)" id="eb-style-footer">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={footer.includeArn ?? true}
            onChange={(e) => onFooterChange({ ...footer, includeArn: e.target.checked })}
          />
          Include ARN / EUIN line
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={footer.includeAddress ?? true}
            onChange={(e) => onFooterChange({ ...footer, includeAddress: e.target.checked })}
          />
          Include firm address
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={footer.includeUnsubscribe ?? true}
            onChange={(e) => onFooterChange({ ...footer, includeUnsubscribe: e.target.checked })}
          />
          Include unsubscribe link
        </label>
        <label htmlFor={`${uid}-custom-footer-text-optional`} className="text-2xs text-muted-foreground mt-2 block">Custom footer text (optional)</label>
        <textarea id={`${uid}-custom-footer-text-optional`}
          rows={2}
          value={footer.customText ?? ""}
          onChange={(e) => onFooterChange({ ...footer, customText: e.target.value })}
          className="input-base text-xs w-full"
        />
      </Section>
    </div>
  );
}

function MergeFieldPicker({ onPick }: { onPick: (f: MergeField) => void }) {
  const cats = mergeFieldsByCategory(useFirmFields());
  const entries = Object.entries(cats);
  // Each category is its own expand/shrink dropdown (first one open by default).
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(entries.map(([c], i) => [c, i === 0]))
  );
  return (
    <div className="space-y-1.5 text-xs">
      <div className="text-xs text-muted-foreground mb-1">Click a field to put it where you are typing.</div>
      {entries.map(([cat, fields]) => (
        <div key={cat} className="rounded-lg border border-border overflow-hidden bg-card">
          <button
            onClick={() => setOpen((o) => ({ ...o, [cat]: !o[cat] }))}
            className="w-full flex items-center gap-2 px-2.5 py-2 text-2xs font-semibold bg-secondary/30 hover:bg-secondary/50 transition-colors"
          >
            <span className="size-1.5 rounded-full bg-primary shrink-0" />
            <span className="flex-1 text-left uppercase tracking-wider text-muted-foreground">{cat}</span>
            <span className="text-2xs text-muted-foreground bg-background rounded-full px-1.5 leading-4">{fields.length}</span>
            <ChevronDown className={`size-3.5 text-muted-foreground shrink-0 transition-transform duration-200 ${open[cat] ? "rotate-180" : ""}`} />
          </button>
          <div className={`grid transition-[grid-template-rows] duration-200 ease-out ${open[cat] ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
            <div className="overflow-hidden">
              <div className="p-1 space-y-0.5">
                {fields.map((f) => (
                  <button
                    key={f.token}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onPick(f)}
                    className="w-full text-left rounded hover:bg-primary/10 p-1.5"
                  >
                    <div className="text-xs font-medium">{f.label}</div>
                    <div className="text-2xs text-muted-foreground font-mono">{`{{${f.token}}}`}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Compact "Insert field" dropdown — drops a merge token into the last-touched
 *  input. preventDefault on mousedown keeps that input focused through the click. */
function FieldMenu({ onPick }: { onPick: (f: MergeField) => void }) {
  const [open, setOpen] = useState(false);
  const cats = mergeFieldsByCategory(useFirmFields());
  return (
    <div className="relative">
      <button
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
        title="Insert a personalisation field"
        className="text-2xs px-1.5 py-1 rounded-md border border-border hover:bg-secondary inline-flex items-center gap-1"
      >
        <Variable className="size-3" /> Field
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 mt-1 z-50 w-60 max-h-72 overflow-y-auto scrollbar-thin card-elevated bg-card p-1.5 text-xs">
            {Object.entries(cats).map(([cat, fields]) => (
              <div key={cat}>
                <div className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground px-1.5 pt-1.5">{cat}</div>
                {fields.map((f) => (
                  <button
                    key={f.token}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => { onPick(f); setOpen(false); }}
                    className="w-full text-left rounded hover:bg-primary/10 p-1.5"
                  >
                    <div className="font-medium">{f.label}</div>
                    <div className="text-2xs text-muted-foreground font-mono">{`{{${f.token}}}`}</div>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Image field with a real upload button (presigned S3 PUT → public URL). */
function ImageUploadInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function pick(file: File) {
    setBusy(true); setErr(null);
    try {
      const presign = await fetch("/api/content-library/upload-url", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: file.name, contentType: file.type || "image/png" }),
      });
      const pj = await presign.json();
      if (!presign.ok) throw new Error(pj.error ?? "Could not start upload");
      const put = await fetch(pj.url, { method: "PUT", headers: { "content-type": file.type || "image/png" }, body: file });
      if (!put.ok) throw new Error(`Upload failed (HTTP ${put.status})`);
      onChange(pj.publicUrl);
    } catch (e: any) { setErr(e?.message ?? "Upload failed"); } finally { setBusy(false); }
  }
  return (
    <FileDrop className="space-y-1.5" label="Drop the picture">
      {/^(https?:|\/)/.test(value ?? "") ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={value} alt="" className="max-h-28 w-full rounded-md border border-border bg-secondary/40 object-contain" />
      ) : null}
      <div className="flex gap-1.5">
        <input value={value ?? ""} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? "https://…/image.png"} aria-label="Image address" className="input-base text-xs flex-1 font-mono min-w-0" />
        <label className="shrink-0 inline-flex items-center gap-1 px-2.5 rounded-md border border-border hover:bg-secondary cursor-pointer text-xs" title="Upload image">
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <UploadCloud className="size-3.5" />} Upload
          <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) pick(f); e.currentTarget.value = ""; }} />
        </label>
      </div>
      {err && <div className="text-xs text-destructive">{err}</div>}
    </FileDrop>
  );
}

// =============================================================================
// CANVAS — per-type block editor (rendered in the right properties panel)
// =============================================================================

function BlockEditor({ block, onChange }: { block: any; onChange: (patch: any) => void }) {
  const uid = useId();
  switch (block.type) {
    case "logo":
      // Size/alignment are per-email overrides; blank falls back to the Theme
      // panel, which is also where the logo image itself is set.
      return (
        <div className="space-y-1.5">
          <div className="text-2xs text-muted-foreground italic">
            The logo image comes from your firm branding (Theme panel).
          </div>
          <div className="flex gap-1.5 items-end">
            <label className="flex-1">
              <span className="text-2xs text-muted-foreground block">Height (px)</span>
              <input
                type="number"
                min={20}
                max={160}
                value={block.height ?? ""}
                placeholder="Theme default"
                onChange={(e) =>
                  onChange({ height: e.target.value === "" ? undefined : Number(e.target.value) })
                }
                className="input-base text-xs w-full tabular-nums"
              />
            </label>
            <SelectInline
              label="Align"
              value={block.align ?? "center"}
              onChange={(v) => onChange({ align: v })}
              options={[
                { value: "left", label: "Left" },
                { value: "center", label: "Center" },
                { value: "right", label: "Right" },
              ]}
            />
          </div>
          <p className="text-2xs text-muted-foreground">Leave height blank to use the theme setting.</p>
        </div>
      );
    case "signature":
      // Every line here resolves per recipient at send time (the client's own
      // RM), so this panel controls WHICH lines appear, not their values.
      return (
        <div className="space-y-2">
          <label className="block">
            <span className="text-2xs text-muted-foreground">Closing line</span>
            <input
              value={block.closing ?? ""}
              onChange={(e) => onChange({ closing: e.target.value })}
              placeholder="Warm regards,"
              className="input-base text-sm w-full mt-0.5"
            />
          </label>
          <label className="block">
            <span className="text-2xs text-muted-foreground">Designation shown under the name</span>
            <input
              value={block.designation ?? ""}
              onChange={(e) => onChange({ designation: e.target.value })}
              placeholder="AMFI Registered Mutual Fund Distributor"
              className="input-base text-xs w-full mt-0.5"
            />
            <span className="text-2xs text-muted-foreground">
              Leave blank for the AMFI registration line. A distributor should not describe itself as an adviser.
            </span>
          </label>
          <div className="flex flex-wrap gap-3 pt-1">
            <Toggle
              label="Signature image"
              checked={block.showSignatureImage !== false}
              onChange={(v) => onChange({ showSignatureImage: v })}
            />
            <Toggle
              label="Designation"
              checked={block.showDesignation !== false}
              onChange={(v) => onChange({ showDesignation: v })}
            />
            <Toggle
              label="Phone & email"
              checked={block.showContact !== false}
              onChange={(v) => onChange({ showContact: v })}
            />
            <Toggle label="Firm & ARN" checked={block.showFirm !== false} onChange={(v) => onChange({ showFirm: v })} />
          </div>
          <div className="flex gap-1.5 items-end">
            <label className="flex-1">
              <span className="text-2xs text-muted-foreground block">Signature height (px)</span>
              <input
                type="number"
                min={24}
                max={120}
                value={block.signatureHeight ?? 56}
                onChange={(e) => onChange({ signatureHeight: Number(e.target.value) })}
                className="input-base text-xs w-full tabular-nums"
              />
            </label>
            <SelectInline
              label="Align"
              value={block.align ?? "left"}
              onChange={(v) => onChange({ align: v })}
              options={[
                { value: "left", label: "Left" },
                { value: "center", label: "Center" },
              ]}
            />
          </div>
          <p className="text-2xs text-muted-foreground">
            The name, phone, email and signature image come from the client&apos;s own relationship manager at send
            time. Each person sets their signature in Settings &rarr; Profile.
          </p>
        </div>
      );
    case "hero":
      return (
        <div className="space-y-1.5">
          <input value={block.title ?? ""} onChange={(e) => onChange({ title: e.target.value })} placeholder="Hero title" className="input-base text-sm w-full" />
          <input value={block.subtitle ?? ""} onChange={(e) => onChange({ subtitle: e.target.value })} placeholder="Subtitle" className="input-base text-xs w-full" />
          <label className="text-2xs text-muted-foreground">Hero image (optional)</label>
          <ImageUploadInput value={block.imageUrl ?? ""} onChange={(v) => onChange({ imageUrl: v })} placeholder="Hero image URL (optional)" />
          <SelectInline label="Align" value={block.align ?? "center"} onChange={(v) => onChange({ align: v })} options={[{ value: "left", label: "Left" }, { value: "center", label: "Center" }]} />
        </div>
      );
    case "heading":
      return (
        <div className="space-y-1.5">
          <input value={block.text ?? ""} onChange={(e) => onChange({ text: e.target.value })} className="input-base text-sm w-full font-semibold" />
          <div className="flex gap-1.5">
            <SelectInline label="Level" value={block.level} onChange={(v) => onChange({ level: v })} options={[{ value: "h1", label: "H1" }, { value: "h2", label: "H2" }, { value: "h3", label: "H3" }]} />
            <SelectInline label="Align" value={block.align ?? "left"} onChange={(v) => onChange({ align: v })} options={[{ value: "left", label: "Left" }, { value: "center", label: "Center" }, { value: "right", label: "Right" }]} />
          </div>
        </div>
      );
    case "text":
      // The words are typed on the email itself; the panel holds the rest.
      return (
        <div className="space-y-2.5">
          <div className="flex flex-wrap gap-3">
            <SelectInline
              label="Style"
              value={block.variant ?? "body"}
              onChange={(v) => onChange({ variant: v === "body" ? undefined : v })}
              options={[
                { value: "body", label: "Body text" },
                { value: "note", label: "Small print" },
              ]}
            />
            <SelectInline label="Align" value={block.align ?? "left"} onChange={(v) => onChange({ align: v })} options={[{ value: "left", label: "Left" }, { value: "center", label: "Center" }, { value: "right", label: "Right" }]} />
          </div>
          <details className="group rounded-lg border border-border">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-muted-foreground">
              <Code className="size-3.5" /> Edit as HTML
              <ChevronDown className="ml-auto size-3.5 transition-transform group-open:rotate-180" />
            </summary>
            <textarea
              rows={6}
              aria-label="Text as HTML"
              value={block.html ?? ""}
              onChange={(e) => onChange({ html: e.target.value })}
              className="input-base m-2 w-auto font-mono text-xs"
              style={{ width: "calc(100% - 1rem)" }}
            />
          </details>
        </div>
      );
    case "columns": {
      const cols: any[] = block.columns ?? [];
      const setCol = (i: number, patch: any) => onChange({ columns: cols.map((c, ix) => (ix === i ? { ...c, ...patch } : c)) });
      const blank = { imageUrl: "", imageAlt: "", heading: "", text: "", linkLabel: "", linkUrl: "" };
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <SelectInline
              label="Columns"
              value={String(cols.length || 2)}
              onChange={(v) => {
                const n = Number(v);
                const next = cols.slice(0, n);
                while (next.length < n) next.push({ ...blank, heading: "Heading", text: "A line or two about it." });
                onChange({ columns: next });
              }}
              options={[
                { value: "1", label: "1" },
                { value: "2", label: "2" },
                { value: "3", label: "3" },
              ]}
            />
            <SelectInline label="Align" value={block.align ?? "left"} onChange={(v) => onChange({ align: v })} options={[{ value: "left", label: "Left" }, { value: "center", label: "Center" }]} />
          </div>
          {cols.map((c, i) => (
            <div key={i} className="space-y-1.5 rounded-lg border border-border p-2.5">
              <div className="text-xs font-semibold text-muted-foreground">Column {i + 1}</div>
              <ImageUploadInput value={c.imageUrl ?? ""} onChange={(v) => setCol(i, { imageUrl: v })} placeholder="Picture (optional)" />
              <input aria-label={`Column ${i + 1} heading`} value={c.heading ?? ""} onChange={(e) => setCol(i, { heading: e.target.value })} placeholder="Heading" className="input-base text-sm w-full font-semibold" />
              <textarea aria-label={`Column ${i + 1} text`} rows={2} value={c.text ?? ""} onChange={(e) => setCol(i, { text: e.target.value })} placeholder="Text" className="input-base text-xs w-full" />
              <div className="grid grid-cols-2 gap-1.5">
                <input aria-label={`Column ${i + 1} link label`} value={c.linkLabel ?? ""} onChange={(e) => setCol(i, { linkLabel: e.target.value })} placeholder="Link text" className="input-base text-xs" />
                <input aria-label={`Column ${i + 1} link address`} value={c.linkUrl ?? ""} onChange={(e) => setCol(i, { linkUrl: e.target.value })} placeholder="https://…" className="input-base text-xs font-mono" />
              </div>
            </div>
          ))}
        </div>
      );
    }
    case "video": {
      const auto = youtubeThumbnail(String(block.url ?? ""));
      return (
        <div className="space-y-2">
          <label className="block">
            <span className="text-xs text-muted-foreground">Video link (YouTube, Vimeo, Drive …)</span>
            <input value={block.url ?? ""} onChange={(e) => onChange({ url: e.target.value })} placeholder="https://youtu.be/…" className="input-base mt-0.5 w-full font-mono text-xs" />
          </label>
          <label className="block">
            <span className="text-xs text-muted-foreground">Link text</span>
            <input value={block.label ?? ""} onChange={(e) => onChange({ label: e.target.value })} placeholder="Watch the video" className="input-base mt-0.5 w-full text-sm" />
          </label>
          <div>
            <div className="mb-0.5 text-xs text-muted-foreground">{auto ? "Thumbnail — YouTube's own is used unless you pick one" : "Thumbnail"}</div>
            <ImageUploadInput value={block.thumbnailUrl ?? ""} onChange={(v) => onChange({ thumbnailUrl: v })} placeholder="Thumbnail picture" />
          </div>
        </div>
      );
    }
    case "button":
      return (
        <div className="space-y-1.5">
          <input value={block.label ?? ""} onChange={(e) => onChange({ label: e.target.value })} placeholder="Button label" className="input-base text-sm w-full" />
          <input value={block.url ?? ""} onChange={(e) => onChange({ url: e.target.value })} placeholder="https://…" className="input-base text-xs w-full font-mono" />
          <div className="flex gap-1.5">
            <SelectInline label="Style" value={block.style ?? "solid"} onChange={(v) => onChange({ style: v })} options={[{ value: "solid", label: "Solid" }, { value: "outline", label: "Outline" }]} />
            <SelectInline label="Align" value={block.align ?? "center"} onChange={(v) => onChange({ align: v })} options={[{ value: "left", label: "Left" }, { value: "center", label: "Center" }, { value: "right", label: "Right" }]} />
            <label className="flex items-center gap-1 text-2xs">
              <input type="checkbox" checked={block.fullWidth ?? false} onChange={(e) => onChange({ fullWidth: e.target.checked })} /> Full width
            </label>
          </div>
        </div>
      );
    case "image":
      return (
        <div className="space-y-1.5">
          <ImageUploadInput value={block.url ?? ""} onChange={(v) => onChange({ url: v })} />
          <div className="grid grid-cols-3 gap-1.5">
            <input value={block.alt ?? ""} onChange={(e) => onChange({ alt: e.target.value })} placeholder="Alt text" className="input-base text-xs col-span-2" />
            <input type="number" value={block.width ?? 560} onChange={(e) => onChange({ width: Number(e.target.value) })} placeholder="Width" className="input-base text-xs" />
          </div>
          <input value={block.linkUrl ?? ""} onChange={(e) => onChange({ linkUrl: e.target.value })} placeholder="Optional link URL (image becomes clickable)" className="input-base text-xs w-full font-mono" />
        </div>
      );
    case "image_row":
      return (
        <div className="space-y-1.5">
          {(block.items ?? []).map((it: any, i: number) => (
            <div key={i} className="space-y-1 rounded-md border border-border p-1.5">
              <div className="text-2xs text-muted-foreground">Image {i + 1}</div>
              <ImageUploadInput value={it.url} onChange={(v) => onChange({ items: block.items.map((x: any, ix: number) => (ix === i ? { ...x, url: v } : x)) })} placeholder={`Image ${i + 1} URL`} />
              <input value={it.alt ?? ""} onChange={(e) => onChange({ items: block.items.map((x: any, ix: number) => (ix === i ? { ...x, alt: e.target.value } : x)) })} placeholder="Alt text" className="input-base text-xs w-full" />
            </div>
          ))}
          <button
            onClick={() =>
              onChange({
                items: [
                  ...(block.items ?? []),
                  { url: "", alt: "" },
                ].slice(0, 3),
              })
            }
            className="btn-ghost text-2xs"
          >
            + Add image (max 3)
          </button>
        </div>
      );
    case "data_table":
      return (
        <div className="space-y-1.5">
          <input value={block.caption ?? ""} onChange={(e) => onChange({ caption: e.target.value })} placeholder="Caption (optional)" className="input-base text-xs w-full" />
          {(block.rows ?? []).map((r: any, i: number) => (
            <div key={i} className="flex gap-1.5 items-center">
              <input value={r.label} onChange={(e) => onChange({ rows: block.rows.map((x: any, ix: number) => (ix === i ? { ...x, label: e.target.value } : x)) })} placeholder="Label" className="input-base text-xs flex-1" />
              <input value={r.value} onChange={(e) => onChange({ rows: block.rows.map((x: any, ix: number) => (ix === i ? { ...x, value: e.target.value } : x)) })} placeholder="Value" className="input-base text-xs flex-1 font-mono" />
              <button onClick={() => onChange({ rows: block.rows.filter((_: any, ix: number) => ix !== i) })} className="btn-icon h-7 text-rose-600">
                <X className="size-3.5" />
              </button>
            </div>
          ))}
          <button onClick={() => onChange({ rows: [...(block.rows ?? []), { label: "", value: "" }] })} className="btn-ghost text-2xs">
            + Add row
          </button>
        </div>
      );
    case "divider":
      return (
        <div className="flex gap-2 items-center">
          <label htmlFor={`${uid}-thickness`} className="text-2xs">Thickness</label>
          <input id={`${uid}-thickness`} type="number" min={1} max={6} value={block.thickness ?? 1} onChange={(e) => onChange({ thickness: Number(e.target.value) })} className="input-base text-xs w-16" />
          <label htmlFor={`${uid}-color`} className="text-2xs">Color</label>
          <input id={`${uid}-color`} type="color" value={block.color ?? "#e5e7eb"} onChange={(e) => onChange({ color: e.target.value })} className="h-7 w-10 rounded border" />
        </div>
      );
    case "spacer":
      return (
        <div className="flex items-center gap-2">
          <label htmlFor={`${uid}-height-px`} className="text-2xs">Height (px)</label>
          <input id={`${uid}-height-px`} type="number" min={4} max={120} value={block.height ?? 24} onChange={(e) => onChange({ height: Number(e.target.value) })} className="input-base text-xs w-20" />
        </div>
      );
    case "quote":
      return (
        <div className="space-y-1.5">
          <textarea rows={2} value={block.text ?? ""} onChange={(e) => onChange({ text: e.target.value })} placeholder="Quote text" className="input-base text-xs w-full italic" />
          <input value={block.author ?? ""} onChange={(e) => onChange({ author: e.target.value })} placeholder="Author (optional)" className="input-base text-xs w-full" />
        </div>
      );
    case "social":
      return (
        <div className="grid grid-cols-2 gap-1.5">
          {Object.entries(block.links ?? {}).map(([k, v]) => (
            <input
              key={k}
              value={String(v ?? "")}
              onChange={(e) => onChange({ links: { ...(block.links ?? {}), [k]: e.target.value } })}
              placeholder={`${k} URL`}
              className="input-base text-xs"
            />
          ))}
        </div>
      );
    case "html":
      return (
        <textarea
          rows={5}
          value={block.html ?? ""}
          onChange={(e) => onChange({ html: e.target.value })}
          placeholder="<!-- Paste custom HTML — merge fields ({{token}}) are supported -->"
          className="input-base text-xs w-full font-mono"
        />
      );
    default:
      return null;
  }
}

// =============================================================================
// HTML mode — the starting code for "Code your own"
// =============================================================================

const DEFAULT_HTML_TEMPLATE = `<!-- Custom HTML email - merge fields {{investor.name}} are supported -->
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f7fb;padding:24px 0;">
  <tr><td align="center">
    <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;">
      <tr><td style="padding:32px;">
        <h1 style="color:#0e2557;margin:0 0 12px;">Welcome, {{investor.name}}</h1>
        <p>Hi {{investor.first_name}},</p>
        <p>Thank you for choosing {{tenant.displayName}}.</p>
        <p style="margin-top:24px;">
          <a href="{{tenant.websiteUrl}}" style="background:#0ea5e9;color:#fff;padding:10px 20px;border-radius:8px;text-decoration:none;">
            Visit our website
          </a>
        </p>
        <hr style="margin:24px 0;border:0;border-top:1px solid #e5e7eb;"/>
        <p style="color:#6b7280;font-size:12px;">
          {{tenant.displayName}} · ARN-{{tenant.arn}}<br/>
          Mutual fund investments are subject to market risks.
        </p>
      </td></tr>
    </table>
  </td></tr>
</table>`;

// =============================================================================
// Small helpers
// =============================================================================

function Section({ title, id, children }: { title: string; id?: string; children: React.ReactNode }) {
  return (
    <div id={id} className="space-y-1.5 scroll-mt-4">
      <div className="text-xs uppercase tracking-wider font-semibold text-muted-foreground">{title}</div>
      {children}
    </div>
  );
}

function ColorRow({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-7 w-10 rounded border" />
      <input value={value} onChange={(e) => onChange(e.target.value)} className="input-base text-xs flex-1 font-mono" />
      <label className="text-2xs text-muted-foreground w-20 text-right">{label}</label>
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-1.5 text-2xs cursor-pointer">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-3.5" />
      <span className="text-muted-foreground">{label}</span>
    </label>
  );
}

function SelectInline({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <label className="flex items-center gap-1.5 text-2xs">
      <span className="text-muted-foreground">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="input-base text-xs">
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}

// =============================================================================
// Factory
// =============================================================================

function mkBlock(type: any, patch: any = {}): EmailBlock {
  const id = uuid();
  const defaults: Record<string, any> = {
    logo: { type: "logo" },
    hero: { type: "hero", title: "Welcome, {{investor.name}}", subtitle: "", imageUrl: "", imageAlt: "", align: "center" },
    heading: { type: "heading", text: "Section heading", level: "h2", align: "left" },
    text: { type: "text", html: "Type your message here.", align: "left" },
    // Never the firm's login page: a client cannot sign in there (see CLAUDE.md).
    button: { type: "button", label: "Visit our website", url: "{{tenant.websiteUrl}}", align: "center", style: "solid", fullWidth: false },
    image: { type: "image", url: "", alt: "", width: 560, align: "center" },
    image_row: { type: "image_row", items: [{ url: "", alt: "" }, { url: "", alt: "" }] },
    data_table: { type: "data_table", caption: "", rows: [{ label: "Scheme", value: "{{transaction.scheme_name}}" }, { label: "Amount", value: "₹{{transaction.amount}}" }, { label: "Date", value: "{{transaction.transaction_date}}" }] },
    divider: { type: "divider", thickness: 1, color: "#e5e7eb" },
    spacer: { type: "spacer", height: 24 },
    quote: { type: "quote", text: "A great client relationship is built on trust.", author: "" },
    signature: {
      type: "signature",
      closing: "Warm regards,",
      showSignatureImage: true,
      signatureHeight: 56,
      showDesignation: true,
      showContact: true,
      showFirm: true,
      align: "left",
    },
    social: { type: "social", links: { website: "", linkedin: "", facebook: "", instagram: "", youtube: "", twitter: "" } },
    html: { type: "html", html: "<!-- Custom HTML — merge fields supported -->" },
    columns: {
      type: "columns",
      align: "left",
      columns: [
        { imageUrl: "", imageAlt: "", heading: "Mutual funds", text: "Goal-based SIPs and lump sums, reviewed with you every year.", linkLabel: "", linkUrl: "" },
        { imageUrl: "", imageAlt: "", heading: "Insurance", text: "Term, health and family cover that fits your plan.", linkLabel: "", linkUrl: "" },
      ],
    },
    video: { type: "video", url: "", thumbnailUrl: "", label: "Watch the video", width: 560 },
  };
  return { id, ...defaults[type], ...patch };
}
